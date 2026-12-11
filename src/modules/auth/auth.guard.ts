import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiException } from '../../common/api-exception.js';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY } from './auth.decorators.js';
import { AuthService } from './auth.service.js';
import type { AuthenticatedRequest } from './auth.types.js';
import { hasPermission, type Permission } from './domain/permissions.js';
import { readSessionToken } from './session-cookie.js';

// ตรวจ session และสิทธิ์ของทุก endpoint — การซ่อนปุ่มที่หน้าเว็บไม่นับเป็นการป้องกัน
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = await this.authService.findUserByToken(
      readSessionToken(request),
    );
    request.user = user ?? undefined;

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }
    if (!user) {
      throw new ApiException(
        HttpStatus.UNAUTHORIZED,
        'AUTH_REQUIRED',
        'Sign in is required',
      );
    }

    const required =
      this.reflector.getAllAndOverride<Permission[]>(
        PERMISSIONS_KEY,
        targets,
      ) ?? [];
    const allowed =
      required.length === 0 ||
      required.some((permission) => hasPermission(user, permission));
    if (!allowed) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'PERMISSION_DENIED',
        'You do not have permission for this action',
      );
    }
    return true;
  }
}
