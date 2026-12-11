import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

// คำตอบจาก Gateway: สถานะ HTTP + เนื้อหา (ข้อความดิบ)
export type GatewayAnswer = { status: number; text: string };

// คำตอบยาวเกินนี้ไม่ใช่คำตอบ QR — ตัดทิ้ง กัน server ส่งข้อมูลมาไม่จบ
const MAX_ANSWER_BYTES = 64 * 1024;

// GenQRPayment รับ GET ที่มี JSON body (ทดสอบ 3 ธ.ค. 2569: POST ได้ 405, GET ได้คำตอบตรวจรหัส)
// fetch ส่ง body กับ GET ไม่ได้ จึงใช้ http/https ของ Node ตรงๆ
export function sendJson(
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body: string;
    timeoutMs: number;
  },
): Promise<GatewayAnswer> {
  const target = new URL(url);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      target,
      {
        method: init.method,
        headers: {
          ...init.headers,
          'content-length': Buffer.byteLength(init.body),
        },
        timeout: init.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_ANSWER_BYTES) {
            req.destroy(new Error('AnswerTooLarge'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            text: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('TimeoutError')));
    req.on('error', reject);
    req.end(init.body);
  });
}
