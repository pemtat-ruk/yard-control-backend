import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ApiException } from '../../common/api-exception.js';
import { env } from '../../config/env.js';
import { basicAuth, qrRequestBody, readQrAnswer } from './domain/kbank-qr.js';
import { sendJson, type GatewayAnswer } from './gateway-request.js';

export type QrRequest = {
  transactionNo: string;
  amount: number;
  expiresAt: Date;
};
// gatewayRef ลงช่อง QRRefNo (varchar(100)): เลขรายการของ DMP (partnerTxnUid) ไว้เทียบยอดกับ DMP/ธนาคาร
// การแจ้งผลจับคู่ด้วยเลขธุรกรรมของเรา (reference1) — null = Gateway ไม่ได้ส่งเลขมา
export type QrResult = { qrPayload: string; gatewayRef: string | null };

// Gateway ไม่ตอบในเวลานี้ = ขอ QR ไม่สำเร็จ (เรียกอยู่ใน transaction ของการจอง จึงห้ามรอนาน)
const GATEWAY_TIMEOUT_MS = 10_000;

export function paymentUnavailable(): ApiException {
  return new ApiException(
    HttpStatus.SERVICE_UNAVAILABLE,
    'PAYMENT_UNAVAILABLE',
    'The payment gateway is not responding',
  );
}

// ข้อ 6.2: ทุกการชำระเงินผ่าน QR Payment ของ Payment Gateway กลาง
// โมดูลอื่นพึ่ง class นี้เท่านั้น — สลับตัวจริง / ตัวจำลองใน PaymentModule ตาม env.paymentGatewayMode
export abstract class PaymentGateway {
  abstract createQr(request: QrRequest): Promise<QrResult>;
}

// ตัวจำลอง: QR เป็นข้อความที่บอกชัดว่าไม่ใช่ของจริง สแกนแล้วจ่ายเงินไม่ได้
@Injectable()
export class MockPaymentGateway extends PaymentGateway {
  createQr({ transactionNo, amount }: QrRequest): Promise<QrResult> {
    return Promise.resolve({
      qrPayload: `YCS-MOCK-QR|${transactionNo}|${amount.toFixed(2)}`,
      // ตัวจำลองไม่มีเลขของ Gateway: ใช้เลขธุรกรรมของเรา บอกชัดว่าเป็นของจำลอง (ไม่ซ้ำเพราะเลขธุรกรรมไม่ซ้ำ)
      gatewayRef: `MOCK-${transactionNo}`,
    });
  }
}

// QR ของกสิกรผ่านระบบ Ewallet ของตลาด (GenQRPayment) — ผลการจ่ายมาทาง PaymentCallbackController
@Injectable()
export class KbankQrGateway extends PaymentGateway {
  private readonly logger = new Logger(KbankQrGateway.name);

  async createQr({ transactionNo, amount }: QrRequest): Promise<QrResult> {
    let answered: GatewayAnswer;
    try {
      // ตามเอกสาร: GET พร้อม JSON body (POST ได้ 405)
      answered = await sendJson(env.paymentGatewayUrl ?? '', {
        method: 'GET',
        headers: {
          'content-type': 'application/json',
          authorization: basicAuth(
            env.paymentPartnerId ?? '',
            env.paymentPartnerSecret ?? '',
          ),
        },
        body: JSON.stringify(qrRequestBody(transactionNo, amount)),
        timeoutMs: GATEWAY_TIMEOUT_MS,
      });
    } catch (error) {
      this.logger.error(
        `QR request failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      throw paymentUnavailable();
    }
    if (answered.status < 200 || answered.status >= 300) {
      // ไม่ log เนื้อหาคำตอบ — บอกแค่สถานะ (Gateway ตอบ 400 เมื่อ partnerId / secret ผิด)
      this.logger.warn(`QR request answered ${answered.status}`);
      throw paymentUnavailable();
    }
    let body: unknown;
    try {
      body = JSON.parse(answered.text);
    } catch {
      body = null;
    }
    const answer = readQrAnswer(body, { transactionNo, amount });
    if (!answer) {
      // QR ที่ยอดหรือเลขอ้างอิงไม่ตรง ห้ามให้ลูกค้าสแกน
      this.logger.warn('QR answer is missing fields or does not match');
      throw paymentUnavailable();
    }
    return { qrPayload: answer.qrPayload, gatewayRef: answer.partnerTxnUid };
  }
}
