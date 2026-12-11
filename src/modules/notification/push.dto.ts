import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsString,
  Matches,
  MaxLength,
  Validate,
  ValidateNested,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { ENDPOINT_MAX, isPushEndpoint } from './push-message.js';

// กุญแจของเครื่องเป็น base64url (p256dh 65 ไบต์ ≈ 87 ตัว, auth 16 ไบต์ ≈ 22 ตัว)
const BASE64URL = /^[A-Za-z0-9_-]+=*$/;

@ValidatorConstraint({ name: 'pushEndpoint' })
class PushEndpointRule implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && isPushEndpoint(value);
  }
  defaultMessage(): string {
    return 'endpoint must be a browser push service URL';
  }
}

export class PushEndpointDto {
  @ApiProperty()
  @IsString()
  @MaxLength(ENDPOINT_MAX)
  @Validate(PushEndpointRule)
  endpoint: string;
}

class PushKeysDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  @Matches(BASE64URL)
  p256dh: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  @Matches(BASE64URL)
  auth: string;
}

// รูปแบบเดียวกับ PushSubscription.toJSON() ของเบราว์เซอร์
export class SavePushSubscriptionDto extends PushEndpointDto {
  @ApiProperty({ type: PushKeysDto })
  @ValidateNested()
  @Type(() => PushKeysDto)
  keys: PushKeysDto;
}
