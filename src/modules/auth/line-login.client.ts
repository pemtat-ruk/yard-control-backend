import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ApiException } from '../../common/api-exception.js';
import { env } from '../../config/env.js';
import {
  authorizeUrl,
  isLineUserId,
  LINE_TOKEN_URL,
  LINE_VERIFY_URL,
  type LineState,
} from './domain/line-login.js';

// LINE ไม่ตอบในเวลานี้ = ถือว่าใช้ไม่ได้ ไม่ให้หน้าเข้าสู่ระบบค้าง
const LINE_TIMEOUT_MS = 10_000;

export function lineUnavailable(): ApiException {
  return new ApiException(
    HttpStatus.SERVICE_UNAVAILABLE,
    'LINE_UNAVAILABLE',
    'LINE Login is not responding',
  );
}

// ตัวเชื่อม LINE Login: พาไปหน้า LINE และแลก code ที่ได้กลับมาเป็น LINE userId
// โมดูลอื่นพึ่ง class นี้เท่านั้น — สลับตัวจริง / ตัวจำลองใน AuthModule ตาม env.lineLoginMode
export abstract class LineLoginClient {
  abstract authorizeUrl(state: LineState): string;
  // ตรวจกับ LINE แล้วคืน userId (sub ของ id_token)
  abstract userIdFrom(code: string, state: LineState): Promise<string>;
}

@Injectable()
export class HttpLineLoginClient extends LineLoginClient {
  private readonly logger = new Logger(HttpLineLoginClient.name);

  authorizeUrl(state: LineState): string {
    return authorizeUrl({
      channelId: env.lineLoginChannelId ?? '',
      callbackUrl: env.lineLoginCallbackUrl ?? '',
      state,
    });
  }

  async userIdFrom(code: string, state: LineState): Promise<string> {
    // 1. แลก code เป็น token — Channel secret อยู่ที่ server เท่านั้น
    const token = await this.post<{ id_token?: string }>(LINE_TOKEN_URL, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: env.lineLoginCallbackUrl ?? '',
      client_id: env.lineLoginChannelId ?? '',
      client_secret: env.lineLoginChannelSecret ?? '',
      code_verifier: state.verifier,
    });
    if (!token.id_token) throw lineUnavailable();
    // 2. ให้ LINE ตรวจ id_token: ลายเซ็น ผู้รับ (channel นี้) วันหมดอายุ และ nonce ของคำขอนี้
    // ไม่เก็บ access token / refresh token — ใช้แค่ userId ตอนนี้แล้วทิ้ง
    const verified = await this.post<{ sub?: string; aud?: string }>(
      LINE_VERIFY_URL,
      {
        id_token: token.id_token,
        client_id: env.lineLoginChannelId ?? '',
        nonce: state.nonce,
      },
    );
    if (
      verified.aud !== env.lineLoginChannelId ||
      !verified.sub ||
      !isLineUserId(verified.sub)
    ) {
      throw lineUnavailable();
    }
    return verified.sub;
  }

  private async post<T>(url: string, body: Record<string, string>): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(body),
        signal: AbortSignal.timeout(LINE_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.error(
        `LINE request failed: ${error instanceof Error ? error.name : 'unknown'}`,
      );
      throw lineUnavailable();
    }
    if (!response.ok) {
      // ไม่ log เนื้อหาคำตอบ (อาจมี token) — บอกแค่ขั้นและสถานะ
      this.logger.warn(
        `LINE ${new URL(url).pathname} answered ${response.status}`,
      );
      throw lineUnavailable();
    }
    return (await response.json()) as T;
  }
}

// ตัวจำลอง (เครื่องพัฒนา / ทดสอบ ที่ใช้ CRM จำลองเท่านั้น): ไม่ไปหน้า LINE
// พากลับมาที่ callback ทันทีด้วย code "mock.<userId>" — userId ตั้งต้นคือผู้ซื้อทดสอบใน CRM จำลอง
export const MOCK_LINE_CODE_PREFIX = 'mock.';
export const MOCK_LINE_USER_ID = `U${'0'.repeat(31)}1`;

@Injectable()
export class MockLineLoginClient extends LineLoginClient {
  authorizeUrl(state: LineState): string {
    const params = new URLSearchParams({
      code: `${MOCK_LINE_CODE_PREFIX}${MOCK_LINE_USER_ID}`,
      state: state.state,
    });
    return `${env.lineLoginCallbackUrl ?? ''}?${params.toString()}`;
  }

  userIdFrom(code: string): Promise<string> {
    const userId = code.startsWith(MOCK_LINE_CODE_PREFIX)
      ? code.slice(MOCK_LINE_CODE_PREFIX.length)
      : '';
    if (!isLineUserId(userId)) return Promise.reject(lineUnavailable());
    return Promise.resolve(userId);
  }
}
