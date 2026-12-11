import { Module } from '@nestjs/common';
import { RoleMatrixService } from './role-matrix.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  controllers: [UsersController],
  providers: [UsersService, RoleMatrixService],
})
export class UsersModule {}
