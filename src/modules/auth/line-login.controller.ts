import { Controller, Get, Logger, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ApiException } from '../../common/api-exception.js';
import { env } from '../../config/env.js';
import { Public } from './auth.decorators.js';
import { AuthService } from './auth.service.js';
import {
  langOf,
  LINE_STATE_TTL_MS,
  newLineState,
  openLineState,
  sameState,
  sealLineState,
  type Lang,
  type LineLoginResult,
} from './domain/line-login.js';
import { LineLoginClient } from './line-login.client.js';
import { SESSION_COOKIE } from './session-cookie.js';

const MS_PER_HOUR = 60 * 60 * 1000;
// เก็บ state / nonce / PKCE ระหว่างไป LINE — ใช้ครั้งเดียวแล้วลบ
const STATE_COOKIE = 'ycs_line';
// sameSite lax: LINE พากลับมาด้วยการเปิดหน้าแบบ GET จึงยังส่ง cookie นี้มาได้ แต่เว็บอื่นส่งคำขออื่นแทนไม่ได้
const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: env.isProduction,
  path: '/',
};
// ต่อ IP: กันการเรียกซ้ำๆ (ทั้งสองขั้นเป็นการเปิดหน้า ไม่มีบัญชีให้นับต่อคน)
const LINE_LIMIT = { default: { limit: 30, ttl: 60_000 } };

// ข้อผิดพลาดจากการเข้าสู่ระบบ → ผลที่หน้าเว็บแสดง
const RESULT_OF_CODE: Record<string, LineLoginResult> = {
  LINE_NOT_REGISTERED: 'not-registered',
  CUSTOMER_INACTIVE: 'inactive',
  LINE_UNAVAILABLE: 'unavailable',
  CRM_UNAVAILABLE: 'unavailable',
};

function readCookie(request: Request, name: string): string | undefined {
  const prefix = `${name}=`;
  return request.headers.cookie
    ?.split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(prefix))
    ?.slice(prefix.length);
}

// หน้าเว็บของเรา (origin แรกใน WEB_ORIGIN) — ไม่รับปลายทางจากคำขอ กันพาไปเว็บอื่น
const webUrl = (lang: Lang, path: string) =>
  `${env.webOrigins[0]}/${lang}${path}`;

@ApiTags('auth')
@Controller('auth/line')
export class LineLoginController {
  private readonly logger = new Logger(LineLoginController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly line: LineLoginClient,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'เปิดใช้เข้าสู่ระบบด้วย LINE หรือไม่ (ผู้ซื้อ)' })
  status(): { enabled: boolean } {
    return { enabled: env.lineLoginMode !== 'off' };
  }

  @Public()
  @Throttle(LINE_LIMIT)
  @Get('start')
  @ApiOperation({ summary: 'พาผู้ซื้อไปหน้าเข้าสู่ระบบของ LINE' })
  start(@Query('lang') lang: unknown, @Res() response: Response): void {
    const language = langOf(lang);
    if (env.lineLoginMode === 'off') {
      response.redirect(webUrl(language, '/login?line=unavailable'));
      return;
    }
    const state = newLineState(language, new Date());
    response.cookie(STATE_COOKIE, sealLineState(state, env.authSecret), {
      ...COOKIE_OPTIONS,
      maxAge: LINE_STATE_TTL_MS,
    });
    response.redirect(this.line.authorizeUrl(state));
  }

  @Public()
  @Throttle(LINE_LIMIT)
  @Get('callback')
  @ApiOperation({ summary: 'LINE พาผู้ซื้อกลับมา: ตรวจแล้วเข้าสู่ระบบ' })
  async callback(
    @Query('code') code: unknown,
    @Query('state') returnedState: unknown,
    @Query('error') error: unknown,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const saved = openLineState(
      readCookie(request, STATE_COOKIE),
      env.authSecret,
      new Date(),
    );
    // ใช้ครั้งเดียว: ลบทันทีไม่ว่าผลจะเป็นอย่างไร
    response.clearCookie(STATE_COOKIE, COOKIE_OPTIONS);
    const lang = saved?.lang ?? 'th';
    const fail = (result: LineLoginResult) =>
      response.redirect(webUrl(lang, `/login?line=${result}`));

    if (env.lineLoginMode === 'off') return fail('unavailable');
    // ไม่มี cookie / หมดเวลา / state ไม่ตรง = ไม่ได้เริ่มจากเบราว์เซอร์นี้ หรือนานเกินไป
    if (!saved || !sameState(saved.state, returnedState)) {
      return fail('expired');
    }
    // ลูกค้ากดยกเลิกที่หน้า LINE
    if (error !== undefined) return fail('cancelled');
    if (typeof code !== 'string' || code === '') return fail('failed');

    try {
      const lineUserId = await this.line.userIdFrom(code, saved);
      const { token } = await this.authService.loginWithLine(lineUserId);
      response.cookie(SESSION_COOKIE, token, {
        ...COOKIE_OPTIONS,
        maxAge: env.sessionTtlHours * MS_PER_HOUR,
      });
      response.redirect(webUrl(lang, ''));
    } catch (caught) {
      const result =
        caught instanceof ApiException
          ? RESULT_OF_CODE[caught.code]
          : undefined;
      if (!result) {
        this.logger.error(
          `LINE login failed: ${caught instanceof Error ? caught.name : 'unknown'}`,
        );
      }
      fail(result ?? 'failed');
    }
  }
}
