import { Body, Controller, Header, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { ApiAcceptedResponse, ApiCreatedResponse } from '@nestjs/swagger';
import {
  acceptedSchema,
  signedUpSchema,
  signupCodeSchema,
  signupSchema,
  type Signup,
  type SignupCode,
} from '@ims/contracts';
import { Public } from '../session/decorators.js';
import { SignupService } from './signup.service.js';

interface HttpRequest {
  ip?: string;
}
const addressOf = (request: HttpRequest) => request.ip ?? 'unknown';

/** Public: the person has no institute yet. The owner logs in normally afterwards. */
@Public()
@Controller('signup')
export class SignupController {
  constructor(@Inject(SignupService) private readonly signups: SignupService) {}

  @Post('code')
  @HttpCode(202)
  @ApiAcceptedResponse({ standardSchema: acceptedSchema })
  async requestCode(
    @Body({ schema: signupCodeSchema }) body: SignupCode,
    @Req() request: HttpRequest,
  ) {
    await this.signups.requestCode(body, addressOf(request));
    return { status: 'accepted' as const };
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: signedUpSchema })
  signUp(@Body({ schema: signupSchema }) body: Signup, @Req() request: HttpRequest) {
    return this.signups.signUp(body, addressOf(request));
  }
}
