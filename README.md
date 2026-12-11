# Yard Control System (YCS) — Backend

REST API ของระบบลานจอดรถจัดเรียงสินค้า: กติกาธุรกิจ ฐานข้อมูล และการเชื่อมต่อระบบภายนอก (CRM, Payment Gateway)

หน้าจออยู่ที่โปรเจค `yard-control-system` ซึ่งมีสรุป requirement (README.md) และรายการงานทั้งระบบ (CHECKLIST.md)

## Tech Stack

- **NestJS 12** (TypeScript, ESM)
- **SQL Server + Prisma 7** (driver adapter `@prisma/adapter-mssql`)
- **class-validator** ตรวจ request, **Swagger** สร้างเอกสาร API
- **Vitest** + supertest สำหรับ unit และ e2e test, **oxlint** + Prettier
- **helmet** (security header), **@nestjs/throttler** (rate limit), **pino** (log แบบ JSON)

## เริ่มต้นใช้งาน

ต้องมี Node.js 22 ขึ้นไป และ SQL Server

```bash
npm install
cp .env.example .env      # แก้ DATABASE_URL ให้ตรงกับเครื่อง
docker compose up -d      # SQL Server สำหรับพัฒนา (ถ้ายังไม่มีฐานข้อมูล)
npm run db:migrate        # สร้างตารางจาก prisma/schema.prisma
npm run db:seed           # ลานจอด A, B และบัญชีพนักงาน CS001 / YD001 / IT001
npm run start:dev         # http://localhost:4000
```

ตรวจสถานะได้ที่ `/api/v1/health` (process ยังทำงาน) และ `/api/v1/ready` (ฐานข้อมูลพร้อม)

ค่าใน `.env` ที่ผิดรูปแบบทำให้แอปไม่เริ่มทำงานและแจ้งทุกข้อที่ผิดพร้อมกัน เมื่อ `NODE_ENV=production` ต้องตั้ง `WEB_ORIGIN` และ `DATABASE_URL` เอง

| คำสั่ง | ใช้ทำอะไร |
|---|---|
| `npm run start:dev` | รันแบบ watch |
| `npm run build` / `npm run start:prod` | build และรัน production |
| `npm test` / `npm run test:e2e` | unit test / e2e test |
| `npm run lint` / `npm run typecheck` / `npm run format` | ตรวจและจัดรูปแบบโค้ด |
| `npm run db:migrate` / `db:deploy` / `db:studio` | จัดการฐานข้อมูล |
| `npm run db:seed` | ข้อมูลตั้งต้นสำหรับเครื่องพัฒนาและเซิร์ฟเวอร์ทดสอบ (รันซ้ำได้) บัญชีทดสอบอยู่ใน `src/seed.ts` (รหัสผ่านพนักงาน `ycs-demo-1234`) |

## API

Base URL: `http://localhost:4000/api/v1` — เอกสารแบบลองยิงได้: `http://localhost:4000/api/docs` (ปิดใน production ยกเว้นเว็บเดโม)

| Method | Path | สิทธิ์ | ทำอะไร |
|---|---|---|---|
| GET | `/health`, `/ready` | เปิด | สถานะระบบ / พร้อมรับ request (503 เมื่อฐานข้อมูลล่ม) |
| POST | `/auth/login` | เปิด | เข้าสู่ระบบ ได้ session cookie แบบ httpOnly — ผู้ขอใช้บริการถูกตรวจกับ CRM ทุกครั้ง พบแล้วเพิ่ม/อัปเดตข้อมูลใน YCS ให้เอง ไม่พบได้ `REGISTER_NOT_IN_CRM` |
| POST | `/auth/register` | เปิด | ลงทะเบียนเปิดสิทธิ์ (ต้องพบข้อมูลใน CRM) |
| GET | `/auth/line` | เปิด | เข้าสู่ระบบด้วย LINE เปิดใช้หรือไม่ (`enabled`) |
| GET | `/auth/line/start?lang=th` | เปิด | ผู้ซื้อเข้าสู่ระบบด้วย LINE: พาไปหน้า LINE (state + nonce + PKCE เก็บใน cookie ที่เซ็นแล้ว อายุ 10 นาที) |
| GET | `/auth/line/callback` | เปิด | LINE พากลับมา: ตรวจ state → แลก code → ให้ LINE ตรวจ id_token → หาผู้ซื้อจาก `LineUserID` ใน CRM → session cookie แล้วพากลับหน้าเว็บ; ไม่สำเร็จพากลับ `/<lang>/login?line=cancelled\|expired\|not-registered\|inactive\|unavailable\|failed` (แรงงานยังใช้เบอร์ + บัตร) |
| POST | `/auth/customers/verify` | `BOOKING_CREATE_ON_BEHALF` | ฝ่ายบริการลูกค้าตรวจผู้ขอใช้บริการกับ CRM ก่อนจองแทน (ประเภท + เบอร์โทร + บัตรแรงงาน) พบแล้วเพิ่ม/อัปเดตใน YCS และคืนข้อมูลลูกค้า — Workflow ข้อ 3 |
| POST | `/auth/logout` | เปิด | ออกจากระบบ |
| GET | `/auth/me` | login | ผู้ใช้ที่ login อยู่และสิทธิ์ที่มี |
| GET | `/rounds` | เปิด | รอบการจอง วันนี้ตามเวลาไทย จำนวนวันจองล่วงหน้า |
| GET / POST | `/rounds/configs` | PRICING_MANAGE หรือ SETTINGS_MANAGE | ตารางรอบแบบมีผลตั้งแต่วันที่ (เวลาเริ่มรอบแรก + ชั่วโมงต่อรอบที่หาร 24 ลงตัว) พร้อม `earliest` = วันแรกที่ตั้งได้ (พ้นช่วงจองล่วงหน้าและพ้นวันสุดท้ายที่มีการจองใช้) |
| DELETE | `/rounds/configs/:id` | PRICING_MANAGE หรือ SETTINGS_MANAGE | ยกเลิกตารางรอบที่ยังไม่เปิดให้จอง |
| POST | `/bookings/quote` | เปิด | คำนวณยอดและตารางชำระเงินก่อนยืนยัน (`skipDates` = วันในช่วงที่ไม่จอง) |
| POST | `/bookings` | จองเอง / จองแทน | สร้างการจองและรายการรอชำระ — จองข้ามวันได้ด้วย `skipDates` (ต้องอยู่ระหว่างวันแรกกับวันสุดท้าย) |
| GET | `/bookings`, `/bookings/:id` | login | ของตนเอง หรือทั้งหมดพร้อมค้นหา (`?q=`) สำหรับพนักงาน |
| POST | `/auth/customers/:id/verify` | `BOOKING_CREATE_ON_BEHALF` | ตรวจลูกค้าที่เลือกจากรายชื่อเดิมกับ CRM อีกครั้งก่อนจองแทน (ตอนสร้างการจอง backend ตรวจซ้ำอีกครั้ง) |
| POST | `/bookings/:id/pay-days` | login | ออก QR ค่าบริการรายวัน หรือขอ QR ใหม่ของการจองที่ยังถือช่องรอชำระ (QR อายุ 5 นาที ไม่เกินกำหนดชำระ) ต้องรวมวันที่ครบกำหนดเร็วที่สุดเสมอ เลือกวันอื่นเพิ่มได้ |
| GET | `/customers` | จองแทน | ค้นหาผู้ขอใช้บริการ |
| GET | `/yard/availability` | login | สถานะช่องจอด ณ ช่วงเวลาที่จะจอง (`skipDates=2026-09-02,2026-09-03`) |
| GET | `/yard/availability/summary` | login | จำนวนช่องว่างของทุกรอบเริ่ม (ช่วงวันเดิม) และทุกวันที่จองล่วงหน้าได้ (รอบเดิม) — query เดียวกับ `/yard/availability`; `available: null` = จองไม่ได้ตามกติกา |
| GET | `/bookings/import/form?userType=` | BOOKING_IMPORT_LONG_TERM | ข้อมูลในแบบฟอร์มนำเข้า: ลาน ช่อง รอบ (รวมที่ตั้งไว้ล่วงหน้า) และรายชื่อลูกค้าที่ลงทะเบียนใน CRM (อ่าน CRM อย่างเดียว ใช้ผลเดิมซ้ำได้ 10 นาที, แรงงานใช้ ~30 วินาที) ชื่อซ้ำต่อท้ายเลขท้ายเบอร์ บันทึกประวัติทุกครั้ง |
| POST | `/bookings/import/preview` | BOOKING_IMPORT_LONG_TERM | ตรวจไฟล์นำเข้าการจองลูกค้าประจำโดยยังไม่บันทึก (`{ csv }`) — แบบฟอร์มผู้ซื้อ/แรงงานของ SA (1 แถว = 1 วัน 1 ช่อง 1 รอบ ไม่เกิน 1,000 แถว รวมแถวของลูกค้า ช่อง และรอบเดียวกันเป็นใบเดียว **ทุกคนตรวจกับ CRM ใหม่ทั้งตอนตรวจและตอนยืนยัน** (แรงงาน = เบอร์ + บัตร, ผู้ซื้อ = เบอร์; ไม่พบ ไม่ได้ลงทะเบียน หรือ CRM ไม่ตอบ = นำเข้าไม่ได้ แรงงานเกิน 300 คนใช้ ~32 วินาที) รอบและช่องตรวจตามวันที่จอง ตารางรอบเปลี่ยน = แยกใบตรงวันนั้น (นับวันก่อนและหลังรวมกันถ้าลูกค้าและช่องเดียวกัน แม้เวลาต่างกัน จึงมีใบวันเดียวได้ ชำระและยกเลิกแยกใบ) ลูกค้าใหม่เพิ่มใน transaction เดียวกับการจอง ถ้ามีชื่อสกุล ชื่อต้องเป็นเจ้าของเบอร์/บัตร ไม่งั้นแถวได้ `IMPORT_NAME_MISMATCH`) หรือแบบเดิม (ไม่เกิน 200 แถว): หาคอลัมน์จากชื่อไทยหรืออังกฤษ, คั่นด้วย , หรือ ;, รับค่าที่ Excel แปลง (เบอร์ไม่มี 0 นำหน้า, วันที่ วัน/เดือน/ปี พ.ศ., เวลา 7:00:00), ข้ามแถวที่ขึ้นต้นด้วย # |
| POST | `/bookings/import` | BOOKING_IMPORT_LONG_TERM | นำเข้าทั้งไฟล์ใน transaction เดียว (ต้องผ่านทุกแถว) — ชำระแบบวันต่อวัน วันสุดท้ายต้องชำระภายใน 1 ชั่วโมงหลังนำเข้า (ไม่เกินเที่ยงคืนก่อนวันแรก) วันอื่นภายในเที่ยงคืนก่อนวันใช้งาน ไม่ชำระงวดใดยกเลิกทั้งใบ; ส่ง `fileName` เพื่อแสดงในรายการที่นำเข้า |
| GET | `/bookings/import/history` | BOOKING_IMPORT_LONG_TERM | รายการไฟล์ที่นำเข้าแล้ว 50 ครั้งล่าสุด: เวลา ผู้นำเข้า ชื่อไฟล์ จำนวน และเลขที่การจอง (อ่านจาก audit log) |
| GET | `/bookings/import/history/:id` | BOOKING_IMPORT_LONG_TERM | การจองที่สร้างจากไฟล์ที่นำเข้าครั้งนั้น: เลขที่ ลูกค้า ช่อง ช่วงวัน และสถานะปัจจุบัน |
| GET / PUT | `/settings` | SETTINGS_MANAGE | ค่าตั้งค่าระบบ: Transaction Prefix, อายุ QR, ระยะชำระค่าปรับ, เวลาแจ้งเตือนก่อนหมดเวลา, ตัวคูณค่าปรับ (ยังไม่เคยบันทึก = ค่าจาก env) |
| POST | `/fines/quote` | FINE_CREATE | คำนวณค่าปรับจอดเกินเวลา ณ ตอนนี้ (`bookingId` + `slotIds` ปรับหลายช่องของการจองเดียวกันในใบเดียว): รอบที่เกิน (รอบละ 4 ชม. ปัดขึ้น) × ราคาต่อช่องต่อรอบของการจอง × ตัวคูณ × จำนวนช่อง — `POST /fines` คำนวณซ้ำเอง ไม่รับยอดจาก client |
| GET | `/users/roles`, `/users/employees`, `/users/employees/count` | USER_VIEW | กลุ่มสิทธิ์ของพนักงาน; พนักงานตาม `scope` (`WITH_ROLE` มีกลุ่มแล้ว = ค่าเริ่มต้น, `ALL` ทั้งบริษัททุกสถานะ) ค้นใน scope ด้วย `q` กรองด้วย `department`, `status` (`ACTIVE` / `INACTIVE`) และ `role` (RoleID หรือ `NONE`) ทีละหน้า `page`; จำนวนแยกตาม scope ฝ่าย สถานะ และกลุ่ม. `isActive` = EmpStatus เป็น `1` (หรือ `A` ของข้อมูลตั้งต้น) ค่าอื่นเข้าสู่ระบบไม่ได้และให้กลุ่มเพิ่มไม่ได้ (`EMPLOYEE_INACTIVE`) ถอนกลุ่มได้ — รอ SA ยืนยันความหมายของ 0, 2, 7, 8 |
| GET | `/users/employees/export` | USER_EXPORT | พนักงานที่มีกลุ่มสิทธิ์ทั้งหมดสำหรับส่งออก (บันทึกประวัติ) |
| PUT | `/users/:code/roles` | USER_ADD / USER_EDIT / USER_DELETE | กำหนดกลุ่มสิทธิ์ของพนักงาน — สิทธิ์ที่ต้องใช้ดูจากการเปลี่ยนแปลงจริง (คนใหม่ / เปลี่ยนกลุ่ม / ถอนทุกกลุ่ม) ให้หรือถอนกลุ่มที่มีสิทธิ์มากกว่าตัวเองไม่ได้ |
| GET | `/users/role-matrix` | ROLE_VIEW หรือ ROLE_EDIT | สิทธิ์ของทุกกลุ่มแยกตามเมนู (จาก `Role_Permission_Matrix`) |
| PUT | `/users/roles/:id/permissions` | ROLE_EDIT | กำหนดสิทธิ์ของกลุ่ม มีผลทันที (ถอน ROLE_EDIT จนตัวเองแก้ไม่ได้ไม่ได้) |
| GET | `/customer-accounts`, `/customer-accounts/export` | CUSTOMER_VIEW / CUSTOMER_EXPORT | รายชื่อผู้ขอใช้บริการทีละหน้า และข้อมูลส่งออก (บันทึกประวัติทุกครั้ง) |
| POST | `/customer-accounts/:id/sync`, `/:id/activate` | CUSTOMER_EDIT | อัปเดตจาก CRM (อ่าน CRM อย่างเดียว) / เปิดบัญชีคืน |
| DELETE | `/customer-accounts/:id` | CUSTOMER_DELETE | ปิดบัญชี ไม่ลบข้อมูล (มีการจองที่ยังใช้อยู่ปิดไม่ได้) |
| GET | `/blacklist` | BLACKLIST_VIEW หรือ BLACKLIST_EDIT | ลูกค้าที่ค้างค่าปรับ และใบที่อนุมัติให้จองได้แล้ว |
| POST | `/blacklist/release`, `/blacklist/block` | BLACKLIST_EDIT | อนุมัติให้จองได้ (**ปิดชั่วคราว** รอ SA) / ปิดสิทธิ์จองอีกครั้ง — เก็บใน `Fine.Reason / ApprovedBy / ApprovedDate` |
| GET | `/bookings/export`, `/fines/export` | BOOKING_EXPORT | ทุกรายการที่ตรงตัวกรองสำหรับส่งออก (ไม่เกิน 1,000) |
| GET | `/reports/fines` | REPORT_FINE_VIEW | รายงานข้อมูลค่าปรับตามเวลาที่บันทึก — รายงานอื่นใช้ REPORT_BOOKING_VIEW / REPORT_PAYMENT_VIEW / DASHBOARD_VIEW |
| GET | `/yard/live` | login | สถานะ ณ เวลานี้ รวมช่องที่หมดเวลา |
| POST | `/yard/inspections` | ตรวจสอบช่องจอด | บันทึกผลตรวจ เฉพาะช่องที่หมดเวลา (สีเหลือง): รถออกแล้ว / รถออกแล้วแต่มีรถอื่นจอด / แจ้งเตือน / ยังจอดอยู่ |
| POST | `/yard/slots/:id/other-vehicle-left` | SLOT_STATUS_EDIT | รถอื่นที่จอดแทนออกแล้ว (กดซ้ำได้ เลิกทำไม่ได้) |
| DELETE | `/yard/inspections/:id` | SLOT_STATUS_EDIT | เลิกทำ "รถออกแล้ว" — ผู้ตรวจคนเดิม ภายใน 10 นาที (`POST /yard/inspections` คืน `id`) |
| GET | `/yard/layout` | เปิด-ปิด / แก้ผัง | ลานจอดและช่องจอดทั้งหมด |
| POST, DELETE | `/yard/lots`, `/yard/slots` | แก้ผัง | เพิ่ม / ลบ ลานจอดและช่องจอด |
| PATCH | `/yard/lots/:id`, `/yard/slots/:id/status` | เปิด-ปิด | เปิด / ปิด / สงวนสิทธิ์ |
| GET, POST | `/rates` | กำหนดราคา | ประวัติและการกำหนดอัตราตามหนังสืออนุญาต |
| GET | `/payments/:id` | login | สถานะการชำระและ QR (เจ้าของรายการหรือพนักงาน) |
| POST | `/payments/:id/mock-pay` | login | จำลองว่าชำระสำเร็จ — ใช้ได้เฉพาะ `PAYMENT_GATEWAY_MODE=mock` |
| POST | `/payments/gateway/callback/:token` | เปิด (token ลับ) | ระบบ Ewallet ของตลาดแจ้งผลการจ่าย QR กสิกร (`PAYMENT_GATEWAY_MODE=kbank`): token ผิด/partnerId ผิด/ไม่รู้จักรายการ = 404; ยอดหรือสกุลเงินไม่ตรง ธนาคารแจ้งไม่สำเร็จ หรือจ่ายหลังหมดเวลา = ตอบ 200 แต่ไม่ยืนยัน และลงประวัติ (`PAYMENT_AMOUNT_MISMATCH` / `PAYMENT_GATEWAY_FAILED` / `PAYMENT_PAID_LATE`); แจ้งซ้ำได้ — Gateway ไม่มีลายเซ็น ห้ามเปิดกับลูกค้าจริงจนกว่าจะมีวิธียืนยันผู้ส่ง |
| GET | `/bookings/schedule` | login | ตารางการจองของตนเอง: ที่กำลังใช้อยู่และที่ยังมาไม่ถึง พร้อมรอบถัดไปที่จองต่อได้ |
| GET | `/reports/bookings` | รายงาน | รายการจองในช่วงวันเวลาที่ทำรายการ กรองตาม `type` `plan` `source` `state` `q` (สูงสุด 1,000 รายการ) |
| GET | `/reports/dashboard` | รายงาน | ภาพรวมการจองตามสถานะการชำระ ประเภทผู้ใช้ ช่องทาง ลานจอด (จำนวนและยอดชำระ) และรายวัน + `previous` ยอดของช่วงก่อนหน้าที่ยาวเท่ากัน; กรองเพิ่มด้วย `lot`, `type`, `customerType` |
| GET, POST | `/fines` | login / ตรวจสอบช่องจอด | รายการค่าปรับ (ช่องที่ปรับ `slotCodes`, เลขที่การจอง, ชำระแล้วมีข้อมูลใบเสร็จ: เลขที่ วันที่ เลขธุรกรรม) / บันทึกค่าปรับ |
| POST | `/fines/:id/payment` | login | รายการชำระที่ใช้ได้ของค่าปรับ (ออก QR ใหม่ถ้าของเดิมหมดอายุ) |
| GET | `/notifications`, POST `/notifications/read-all` | login | การแจ้งเตือนในเว็บ |
| GET | `/reports/payments` | รายงาน | สรุปยอดชำระตามช่วงวันและเวลา |

**สิทธิ์ของพนักงาน** มาจากข้อมูลของ SA (`Accounts_Roles` → `Role_Permission_Matrix` → `Permission_Actions`) แปลงเป็นสิทธิ์ของระบบที่ `auth/domain/role-permissions.ts` ที่เดียว:

- แถวที่ไม่มี Action = ทั้งเมนู (แถวของเมนูย่อย = ดูอย่างเดียว); Action ที่ไม่ตรงกับเมนูของแถวให้แค่ดู; รหัสที่ไม่รู้จักไม่ให้สิทธิ์
- ผัง ราคา และค่าระบบไม่มีรหัสใน SA จึงให้ผู้ที่มี `can_st_edit_role_permission`
- การจอง ค่าปรับ และ QR ทีละรายการตรวจที่ `auth/domain/record-access.ts`: ลูกค้าเฉพาะของตนเอง พนักงานต้องมีสิทธิ์ของเมนู หรือเป็นผู้บันทึกรายการนั้น
- ฐานข้อมูลที่ตั้งเอง: `npm run db:seed` ใส่สิทธิ์ชุดเดียวกับ SA (125 แถว) และแปลงรหัสเดิมให้ครั้งเดียว — `SEED_TARGET=sa` ไม่แตะสิทธิ์

**SystemErrorLog** บันทึก error ที่ไม่คาดคิดของทุก endpoint (`common/error-log.interceptor.ts`, รหัสของงานสำคัญกำหนดด้วย `@LogFailure`), งานตามเวลา (เรื่องเดิมไม่เกินชั่วโมงละครั้ง), CRM ไม่ตอบ, ไฟล์นำเข้าผิดรูปแบบ และรหัสผ่านผิด ข้อความเป็นค่าคงที่ ไม่มีข้อมูลลูกค้า

"เปิด" = ไม่ต้อง login (ติด `@Public()`), "login" = ผู้ใช้ทุกคนที่ login, นอกนั้นคือสิทธิ์รายบุคคลตามข้อ 2 ของ requirement ผู้ขอใช้บริการเข้าถึงได้เฉพาะข้อมูลของตนเอง รายการของคนอื่นตอบ 404

ทุก endpoint ตอบรูปแบบเดียวกัน:

```jsonc
{ "data": { ... } }                                                        // สำเร็จ
{ "error": { "code": "BOOKING_INVALID", "message": "...", "details": [], "requestId": "..." } } // ผิดพลาด
```

ทุก response มี header `X-Request-Id` (ใช้ค่าที่ client ส่งมา หรือสร้างให้ใหม่) ค่าเดียวกันอยู่ใน `error.requestId` และใน log ใช้ตามหา log ของ request ที่ผู้ใช้แจ้งปัญหา

| HTTP | code | เมื่อไร |
|---|---|---|
| 400 | `VALIDATION_FAILED` | รูปแบบ request ผิด (`details` คือรายการที่ผิด) |
| 422 | `BOOKING_INVALID` | ผิดกติกาการจอง (`details` คือรหัสกติกา เช่น `START_TOO_FAR_AHEAD`, `SKIP_DATE_INVALID` = วันที่ข้ามไม่อยู่ระหว่างวันแรกกับวันสุดท้าย) |
| 422 | `PAYMENT_PLAN_NOT_ALLOWED` | เลือกชำระวันต่อวันกับการจองระยะสั้น |
| 401 | `AUTH_REQUIRED` | ยังไม่ login หรือ session หมดอายุ |
| 401 | `AUTH_INVALID_CREDENTIALS` | login ไม่ผ่าน (ข้อความเดียวกันทุกกรณี) |
| 403 | `PERMISSION_DENIED` | ไม่มีสิทธิ์ทำรายการนี้ |
| 422 | `REGISTER_NOT_IN_CRM` | ไม่พบข้อมูลผู้ขอใช้บริการใน CRM |
| 409 | `REGISTER_ALREADY_EXISTS` | ลงทะเบียนไปแล้ว |
| 409 | `CUSTOMER_TYPE_MISMATCH` | ตรวจลูกค้าก่อนจองแทน / ลงทะเบียน: เบอร์นี้เปิดสิทธิ์ไว้เป็นลูกค้าอีกประเภท |
| 422 | `CUSTOMER_INACTIVE` | ตรวจลูกค้าก่อนจองแทน / จองแทน: บัญชีลูกค้าถูกปิดใช้งาน |
| 409 | `BOOKING_SLOT_TAKEN` | ช่องถูกจองตัดหน้า (ชน unique ของ `slot_occupancies`) |
| 422 | `BOOKING_SLOT_NOT_BOOKABLE` | ช่องปิด สงวนสิทธิ์ หรือไม่มีอยู่ |
| 422 | `BOOKING_UNPAID_FINE` | ผู้จองมีค่าปรับค้างชำระ จองไม่ได้จนกว่าจะชำระ |
| 409 | `FINE_ALREADY_PAID` | ค่าปรับนี้ชำระแล้ว ออกรายการชำระใหม่ไม่ได้ |
| 409 | `FINE_ALREADY_ISSUED` | ช่องนี้ถูกบันทึกค่าปรับของการจอดเกินครั้งนี้แล้ว (`details` = รหัสช่อง) |
| 409 | `PRICE_CHANGED` | ราคาเปลี่ยนหลังผู้ใช้เห็นยอด (`expectedTotal` ไม่ตรง) — `details` = ยอดใหม่ |
| 413 | `PAYLOAD_TOO_LARGE` | ข้อมูลที่ส่งใหญ่เกินเพดาน (เช่น ไฟล์นำเข้า) |
| 422 | `BOOKING_CUSTOMER_INVALID` | จองแทน: ไม่พบผู้ขอใช้บริการ |
| 422 | `BOOKING_FIRST_DUE_REQUIRED` | ยังไม่ได้รวมวันที่ครบกำหนดเร็วที่สุด (`details` = วันที่ต้องรวม) |
| 422 | `BOOKING_DAYS_NOT_PAYABLE` | ชำระรายวันไม่ได้ (ชำระแล้ว หรือการจองไม่ได้ใช้งานอยู่) |
| 409 | `PAYMENT_EXPIRED` | รายการชำระหมดอายุ |
| 409 | `SLOT_HAS_BOOKINGS` | ปิด/ลบช่องที่ยังมีการจองค้างอยู่ (ลบจากหน้าจัดผัง: `details` = เลขช่อง) |
| 409 | `SLOT_CODE_TAKEN` | เลขช่องซ้ำกับช่องที่มีอยู่ในลาน (`details` = เลขช่อง) |
| 400 | `LAYOUT_INVALID` | ผังของลานผิดรูปแบบ |
| 400 | `LAYOUT_UNKNOWN_SLOT` | ผังมีช่องที่ลานนี้ไม่มี (`details` = เลขช่อง) |
| 400 | `LAYOUT_DUPLICATE_SLOT` | ผังวางช่องเดียวกันซ้ำ (`details` = เลขช่อง) |
| 422 | `INSPECTION_UNDO_EXPIRED` / `INSPECTION_UNDO_NOT_ALLOWED` | เลยเวลาเลิกทำ หรือไม่ใช่ผู้ตรวจที่บันทึก |
| 422 | `ROUND_HOURS_INVALID` / `ROUND_FIRST_HOUR_INVALID` / `ROUND_EFFECTIVE_TOO_SOON` | ตารางรอบไม่ถูกต้อง หรือวันมีผลอยู่ในช่วงที่จองได้แล้ว |
| 409 | `ROUND_CONFIG_IN_USE` | ยกเลิกตารางรอบไม่ได้ มีการจองใช้ตารางนั้นแล้ว |
| 409 | `ROUND_CONFIG_CHANGED` | ตารางรอบถูกเปลี่ยนระหว่างนำเข้าไฟล์ ไม่มีอะไรถูกบันทึก ต้องตรวจไฟล์ใหม่ |
| 409 | `ROUND_CONFIG_HAS_BOOKINGS` | มีการจองใช้วันนั้นแล้ว (`details[0]` = วันแรกที่ตั้งได้) |
| 422 | `FINE_NOT_OVERTIME` | ช่องยังไม่เกินเวลาที่จอง จึงปรับไม่ได้ |
| 422 | `FINE_BOOKING_INVALID` | ค่าปรับ: ไม่พบการจอง หรือการจองไม่ได้ใช้ช่องนี้ |
| 422 | `IMPORT_HEADER_INVALID` / `IMPORT_TOO_MANY_ROWS` | ไฟล์นำเข้าไม่ใช่แบบฟอร์ม หรือเกิน 1,000 แถว (แบบเดิม 200 แถว) |
| 503 | `CRM_UNAVAILABLE` | ฐานข้อมูล CRM ไม่ตอบ |
| 422 | `BOOKING_IMPORT_INVALID` | นำเข้าไม่ได้เพราะมีแถวที่ไม่ผ่าน (ดูผลจาก preview) |
| 422 | `PERMISSION_NOT_ALLOWED` / `PERMISSION_SELF_LOCKOUT` | ให้หรือถอนกลุ่มที่มีสิทธิ์มากกว่าตัวเอง หรือทำให้ตัวเองแก้สิทธิ์ของกลุ่มไม่ได้ |
| 422 | `ROLE_NOT_FOUND` / `ROLE_PERMISSION_INVALID` | ไม่มีกลุ่มสิทธิ์ หรือไม่มีสิทธิ์ข้อนี้ |
| 403 | `BLACKLIST_RELEASE_OFF` | ปิดการอนุมัติ Blacklist ชั่วคราว รอ SA ยืนยันกติกา (`BLACKLIST_RELEASE_ENABLED`) |
| 422 | `ROLE_PERMISSION_NEEDS_VIEW` | สิทธิ์ของกลุ่มมีพิมพ์ ส่งออก หรือแก้ไข แต่ไม่มีสิทธิ์ดูของเมนูย่อยเดียวกัน |
| 409 | `BLACKLIST_CHANGED` | ค่าปรับเปลี่ยนไปหลังผู้อนุมัติเปิดหน้า (เพิ่งชำระ หรือมีคนอนุมัติก่อน) |
| 409 | `CUSTOMER_HAS_BOOKINGS` | ปิดบัญชีลูกค้าที่ยังมีการจองที่ใช้อยู่หรือกำลังจะถึงไม่ได้ |
| 422 | `REPORT_RANGE_INVALID` | ช่วงเวลารายงานไม่ถูกต้อง (ไม่เกิน 366 วัน) |
| 404 | `NOT_FOUND` | ไม่มี endpoint นี้ |
| 404 | `RECORD_NOT_FOUND` | ไม่พบข้อมูลที่จะแก้ไขหรือลบ |
| 409 | `DUPLICATE_ENTRY` | ข้อมูลซ้ำกับที่มีอยู่ (ชน unique ในฐานข้อมูล) |
| 409 | `RELATED_RECORD_CONFLICT` | ข้อมูลยังถูกอ้างถึงจากที่อื่น |
| 429 | `TOO_MANY_REQUESTS` | เรียกถี่เกิน `RATE_LIMIT_MAX` ครั้งต่อ `RATE_LIMIT_WINDOW_MS` |
| 500 | `INTERNAL_ERROR` | ข้อผิดพลาดที่ไม่คาดคิด (รายละเอียดอยู่ใน log) |
| 503 | `NOT_READY` | `/ready` เท่านั้น: ฐานข้อมูลยังเชื่อมต่อไม่ได้ |

## ความปลอดภัยและการทำงานใน production

ตั้งค่าทั้งหมดอยู่ที่ `src/app.setup.ts` และ `src/app.module.ts`

| เรื่อง | ทำอย่างไร |
|---|---|
| Security header | `helmet`: nosniff, HSTS, CSP, กัน clickjacking, ซ่อน `X-Powered-By` |
| Rate limit | ต่อ IP ทุก endpoint ยกเว้น `/health` และ `/ready` ตัวนับอยู่ในหน่วยความจำของ process ถ้ารันหลาย instance ต้องย้ายไป storage กลาง |
| จำกัดการเข้าสู่ระบบ | เข้าสู่ระบบ ลงทะเบียน และตรวจลูกค้า (`@LimitSignIn()`): แต่ละ endpoint ไม่เกิน 10 ครั้ง/นาที ต่อบัญชีต่อ IP และ 30 ครั้ง/นาที ต่อ IP รวมทุกบัญชี ตั้ง `TRUST_PROXY_HOPS` ผิด = ทุกคนใช้โควตา 30 ครั้งร่วมกัน |
| ออกจากระบบ | session นั้นใช้ต่อไม่ได้ทันที แม้ cookie ถูกคัดลอกไป (จำในหน่วยความจำ และอ่านคืนจาก `AuditLog` ตอนเริ่มแอป; หลาย instance ต้องใช้ที่เก็บกลาง) |
| ที่อยู่ที่เปิดรับ | เครื่องพัฒนารับเฉพาะ `localhost`, production รับทุกที่อยู่ (เปลี่ยนด้วย `LISTEN_HOST`) |
| ของสำหรับทดสอบ | production ปิดการจำลองชำระเงิน การสร้างบัญชีทดสอบ และเอกสาร API และไม่เริ่มทำงานถ้าใช้ CRM จำลอง — เปิดเฉพาะเว็บเดโมที่ใช้ข้อมูลสมมติด้วย `DEMO_MODE=true` (ห้ามตั้งบนระบบจริง) |
| IP จริงของ client | ตั้ง `TRUST_PROXY_HOPS` ให้เท่ากับจำนวน reverse proxy หน้าแอป |
| CORS | เฉพาะ origin ใน `WEB_ORIGIN` ไม่รับ `*` |
| Log | JSON 1 บรรทัดต่อ request ออก stdout (method, url, status, เวลา, IP, request id) ไม่ log header และ body |
| Error | error ที่ไม่คาดคิดตอบ `INTERNAL_ERROR` รายละเอียดอยู่ใน log เท่านั้น |
| ปิดแอป | รับ SIGTERM / SIGINT แล้วรอ request เดิมจบและปิดการเชื่อมต่อฐานข้อมูล |

## Deploy ขึ้น Render

`render.yaml` สร้าง backend (`ycs-backend`) และ frontend (`ycs-frontend` จาก repo `yard-control-system`) ในครั้งเดียว ฐานข้อมูลเป็น SQL Server ซึ่ง Render ไม่มีให้ ต้องสร้างไว้ภายนอกก่อน

0. สร้างฐาน SQL Server (เช่น Azure SQL Database) ตั้ง collation `Thai_CI_AS` และเปิด firewall ให้ backend บน Render ต่อเข้าได้
1. Render Dashboard → **New → Blueprint** → เลือก repo นี้
2. กรอกค่าที่ Render ถาม (URL ของ service คือ `https://<ชื่อ>.onrender.com`):
   - `DATABASE_URL` = `sqlserver://<host>:1433;database=<db>;user=<user>;password=<pass>;encrypt=true`
   - `WEB_ORIGIN` = URL ของ frontend เช่น `https://ycs-frontend.onrender.com`
   - `BACKEND_URL` (ของ frontend) = URL ของ backend เช่น `https://ycs-backend.onrender.com` ไม่มี `/api/v1`
3. ถ้า Render ต่อท้ายชื่อ service เพราะชื่อซ้ำ ให้แก้สองค่านี้ตาม URL จริง แล้วกด Manual Deploy ทั้งสอง service (frontend ใช้ `BACKEND_URL` ตอน build)
4. ข้อมูลตั้งต้นใส่ให้เองทุกครั้งที่ backend เริ่มทำงาน (`node dist/seed.js` ใน startCommand): ลานจอดจริง 5 ลาน และราคาตั้งต้น ส่วนเว็บเดโมที่ตั้ง `DEMO_MODE=true` จะมีพนักงาน CS001 / YD001 / IT001 (รหัสผ่าน `ycs-demo-1234`), ลูกค้าทดสอบ `0800000001` และเสื้อเขียว `LB9001` · `0800000002` ด้วย (รหัสผ่านพนักงานตั้งกลับเป็นค่าทดสอบทุกครั้ง) — ฐานข้อมูลที่เคยสร้างบัญชีทดสอบแล้ว ปิด `DEMO_MODE` ไม่ได้ลบบัญชีเดิม ต้องลบเอง
5. `render.yaml` ใช้ CRM จำลอง backend จึงไม่เริ่มทำงานจนกว่าจะเลือก: **เว็บเดโม** ตั้ง `DEMO_MODE=true` ที่ backend และ `NEXT_PUBLIC_DEMO_MODE=true` ที่ frontend (ก่อน build) หรือ **ระบบจริง** ตั้ง `CRM_MODE=db` และ `CRM_DATABASE_URL`

ทำไมตั้งแบบนี้

- **frontend ส่งต่อ `/api/v1` ไป backend** (rewrite ใน `next.config.ts` ของ frontend): session cookie เป็น `SameSite=Lax` เบราว์เซอร์ไม่ส่งข้ามโดเมน `*.onrender.com` คนละ service จึงให้เบราว์เซอร์คุยกับโดเมนของ frontend โดเมนเดียว
- **migrate ตอนเริ่มแอป** (`startCommand`): แบบฟรีไม่มี Pre-Deploy Command; `prisma migrate deploy` รันซ้ำได้
- **`npm ci --include=dev`**: `NODE_ENV=production` ทำให้ npm ข้ามเครื่องมือ build
- **`TRUST_PROXY_HOPS`**: หลัง deploy ให้ดูค่า `ip` ใน log ของ backend (Render → Logs) ถ้าคำขอจากคนละเครื่องได้ ip เดียวกัน (ip ของ frontend) ให้เพิ่มค่าทีละ 1 จนได้ ip ของผู้ใช้ — ไม่อย่างนั้น rate limit จะนับทุกคนรวมกัน

ข้อจำกัดของแบบฟรี: service หลับเมื่อไม่มีคนใช้ ~15 นาที (คำขอแรกช้า ~1 นาที และงานตามเวลา เช่น ยกเลิกการจองที่ไม่ชำระ ไม่ทำงานระหว่างหลับ) — ใช้งานจริงเปลี่ยน `plan` ใน `render.yaml`

## กติกาฐานข้อมูล

- ชื่อตารางพหูพจน์ snake_case, คอลัมน์ snake_case ผ่าน `@map`, เวลาลงท้าย `_at`, เลขที่เอกสารลงท้าย `_no`, FK ลงท้าย `_id` และต้องมี relation (foreign key) ทุกตัว พร้อม index ถ้าถูกค้นบ่อย
- เวลาเป็น `timestamptz` (เก็บ UTC), วันบริการเป็น `date`, เงินเป็น `Decimal(12,2)`
- ใบเสร็จเก็บภาษี ณ วันที่ออก (`vat_rate_percent`, `amount_before_vat`, `vat_amount`) — ห้ามคำนวณภาษีของใบที่ออกแล้วใหม่
- CHECK constraint (ยอดเงินไม่ติดลบ, วันเริ่ม ≤ วันสิ้นสุด, ชั่วโมงต่อรอบหาร 24 ลงตัว ฯลฯ) อยู่ใน migration `20261027020000_schema_review` — Prisma ไม่รู้จัก CHECK จึงไม่ปรากฏใน `schema.prisma`
- migration ที่เปลี่ยนชนิดคอลัมน์หรือเพิ่มคอลัมน์ NOT NULL ให้ตรวจ SQL ที่ Prisma สร้างก่อนเสมอ (อาจลบแล้วสร้างคอลัมน์ใหม่จนข้อมูลหาย) และเติมค่าข้อมูลเดิมในไฟล์ migration

## โครงสร้างโปรเจค

```
prisma/schema.prisma          โครงสร้างฐานข้อมูลทั้งระบบ
src/
  main.ts                     เริ่มแอป + Swagger
  app.setup.ts                ตั้งค่ากลาง: prefix, CORS, validation, รูปแบบ response
  app.module.ts
  config/env.ts               ค่าจาก environment ทั้งหมด
  common/                     ของใช้ร่วม: ApiException, filter, interceptor, http-logger, service-date
  prisma/                     PrismaService
  seed.ts                     ข้อมูลตั้งต้นสำหรับเครื่องพัฒนา
  modules/
    auth/                     login, ลงทะเบียน, session cookie, guard ตรวจสิทธิ์ทุก endpoint
    crm/                      ตัวเชื่อม CRM (ตอนนี้เป็นตัวจำลอง)
    yard/                     ผังลานจอด สถานะช่อง ผลตรวจหน้างาน
    pricing/                  อัตราค่าบริการตามหนังสืออนุญาต
    booking/                  รอบการจอง คำนวณยอด สร้างการจอง ชำระรายวัน นำเข้าการจองลูกค้าประจำ (CSV)
    payment/                  รายการชำระ ตัวเชื่อม Payment Gateway (ตัวจำลอง) ใบเสร็จ ตั๋ว
    fine/                     ค่าปรับ
    notification/             การแจ้งเตือนในเว็บ
    report/                   รายงานสรุปยอดชำระ
    jobs/                     งานตามเวลา
    rounds/                   ตารางรอบแบบมีผลตั้งแต่วันที่ (ค่าตั้งต้น 07:00 รอบละ 4 ชม.)
    settings/                 ค่าตั้งค่าระบบที่ฝ่าย IT ปรับได้ (ทับค่าจาก env)
    users/                    สิทธิ์รายบุคคลของพนักงาน
    audit/                    บันทึกการกระทำสำคัญ
    health/
test/app.e2e-spec.ts          ทดสอบ API ผ่าน HTTP
.claude/skills/ycs-backend-standards/   มาตรฐานโค้ดของโปรเจค
```

แต่ละโมดูลแบ่ง 3 ชั้น: **controller** รับ-ส่งข้อมูล → **service** ประกอบขั้นตอนและคุยกับฐานข้อมูล → **domain** กติกาจาก requirement เป็น function ธรรมดาที่ทดสอบได้โดยไม่ต้องเปิดแอป

## ระบบภายนอกและงานตามเวลา

| ส่วน | ตอนนี้ | เมื่อได้ spec จริง |
|---|---|---|
| CRM | `MockCrmClient`: พบข้อมูลของทุกเบอร์ ยกเว้นเบอร์ที่ลงท้าย `0000` | เพิ่ม class ที่สืบจาก `CrmClient` แล้วสลับใน `CrmModule` |
| Payment Gateway | `MockPaymentGateway`: QR เป็นข้อความจำลอง ยืนยันการชำระด้วย `POST /payments/:id/mock-pay` | เพิ่ม class ที่สืบจาก `PaymentGateway` และ endpoint รับ webhook ที่เรียก `PaymentService.settle()` |
| แจ้งเตือน | ในเว็บอย่างเดียว (`notifications`) | เพิ่มช่องทางภายนอก (SMS / LINE) ใน `JobsService` |

งานตามเวลาอยู่ที่ `modules/jobs` รันทุกนาทีใน process เดียวกับ API: ปิด QR ที่หมดอายุ (ไม่ยกเลิกการจอง), ยกเลิกการจองที่ยังไม่ชำระเมื่อหมดเวลาถือช่อง (`QR_TTL_MINUTES`), ยกเลิกการจองที่มีงวดเลยกำหนด (รายวันภายในเที่ยงคืน, รายการนำเข้า 1 วันภายใน 1 ชั่วโมง), ปิดการจองที่ใช้บริการครบ, แจ้งเตือนก่อนหมดเวลา 15 นาทีและแจ้งผู้ตรวจสอบเมื่อหมดเวลา (ไม่แจ้งถ้าผู้จองคนเดิมจองทุกช่องไว้ในรอบถัดไปทันที), เตือนผู้จองแบบวันต่อวันเมื่อเหลือ 30 นาทีก่อนครบกำหนดชำระ เมื่อรันหลาย instance ให้ตั้ง `RUN_JOBS=true` ไว้ตัวเดียว

## การตีความที่ต้องยืนยันกับผู้ใช้งาน

โค้ดเลือกทางใดทางหนึ่งไว้แล้วเพื่อให้ระบบทำงานได้ และมี comment `[ถาม ข้อ N]` กำกับ:

- **login ผู้ขอใช้บริการ**: เบอร์โทรอย่างเดียวตามเอกสาร ยังไม่มี OTP ใครรู้เบอร์ก็เข้าได้
- **รหัสผ่านพนักงาน**: เก็บใน YCS เอง (scrypt) ยังไม่ต่อ AD / HR
- **ชำระวันต่อวัน**: วันที่ครบกำหนดก่อนหมดเวลาถือช่อง (เช่น เริ่มวันนี้ หรือจองใกล้เที่ยงคืน) ถูกรวมเข้ายอดชำระทันที
- **ราคา**: ระดับทั้งระบบ และใช้อัตรา ณ วันบริการแรกตลอดทั้งการจอง
- **หมดเวลา**: นับจากเวลาที่จอง ไม่มี check-in / check-out ช่องพ้นสถานะหมดเวลาเมื่อผู้ตรวจสอบบันทึกว่ารถออก หรือครบ 24 ชั่วโมง บันทึกว่ารถออกก่อนหมดเวลาไม่ได้
- **มีรถอื่นจอด** (`inspection/other-vehicle.ts`): ผลตรวจ `OCCUPIED` ที่สถานะช่องยังเป็น `OCCUPIED` — ช่องไม่ว่างและจองรอบปัจจุบันกับรอบถัดไปไม่ได้ จนผู้ตรวจบันทึกว่ารถคันนั้นออก (สถานะเป็น `AVAILABLE` ผลตรวจคงเดิม) ไม่ยกเลิกหรือย้ายการจองที่มีอยู่ และปรับผู้จองคนเดิมไม่ได้
- **ค่าปรับ**: ผู้ตรวจสอบกรอกเหตุผลและยอดเงินเอง ไม่มีอัตราตายตัว

## สถานะปัจจุบัน

ทำแล้ว: login 3 กลุ่ม + ลงทะเบียน + สิทธิ์รายบุคคลทุก endpoint, ผังลานจอดและสถานะช่อง, ราคา, การจอง (กันจองซ้อนที่ฐานข้อมูล, จองแทน, ชำระวันต่อวัน), การชำระเงินผ่านตัวจำลอง + ตั๋ว + ใบเสร็จ, ตรวจสอบช่องจอดและค่าปรับ, แจ้งเตือนในเว็บ, รายงาน, งานตามเวลา, audit log ของการกระทำสำคัญ

ยังไม่ได้ทำ: เชื่อม CRM และ Payment Gateway จริง (รวม webhook), OTP, นำเข้าการจองลูกค้าประจำ, จัดการผู้ใช้พนักงานและให้/ถอนสิทธิ์ผ่าน API, ตั้งค่าระบบผ่าน API, หน้าค้นหา audit log, export รายงาน, อัปเดตผังแบบ push (ตอนนี้หน้าเว็บโหลดซ้ำเป็นระยะ), worker แยก process, e2e test กับฐานข้อมูลจริง (ตอนนี้ทดสอบ flow ด้วยการยิง API บนเครื่องพัฒนา)
