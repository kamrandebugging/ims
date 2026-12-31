import { Body, Controller, Header, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiAcceptedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  acceptedSchema,
  authenticatorKeySchema,
  codeRequestSchema,
  codeVerifySchema,
  forgotPasswordSchema,
  loginResultSchema,
  loginSchema,
  passwordChangedSchema,
  resetPasswordSchema,
  secondFactorSchema,
  signedInSchema,
  totpSetupSchema,
  type CodeRequest,
  type CodeVerify,
  type Login,
  type ResetPassword,
  type SecondFactor,
} from '@ims/contracts';
import { Public } from '../session/decorators.js';
import { sessionCookies } from '../session/session-cookies.js';
import { CodeLoginService } from './code-login.service.js';
import { cookie, DEVICE_COOKIE, readCookie } from './cookies.js';
import { LoginService, TRUSTED_DAYS } from './login.service.js';
import { PasswordResetService } from './password-reset.service.js';

/** The parts of the request and answer that are used here. */
interface HttpRequest {
  ip?: string;
  headers: { cookie?: string };
}
interface HttpResponse {
  setHeader(name: string, value: string | string[]): void;
}

const addressOf = (request: HttpRequest) => request.ip ?? 'unknown';

/** The login steps. All public: they are how a session starts. */
@Public()
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(LoginService) private readonly logins: LoginService,
    @Inject(PasswordResetService) private readonly resets: PasswordResetService,
    @Inject(CodeLoginService) private readonly codeLogins: CodeLoginService,
  ) {}

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: loginResultSchema })
  async login(
    @Body({ schema: loginSchema }) body: Login,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ) {
    const device = readCookie(request.headers.cookie, DEVICE_COOKIE);
    const { tokens, ...result } = await this.logins.login(body, addressOf(request), device);
    if (tokens) response.setHeader('Set-Cookie', sessionCookies(tokens));
    return result;
  }

  @Post('totp/setup')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: authenticatorKeySchema })
  setUpAuthenticator(@Body({ schema: totpSetupSchema }) body: { ticket: string }) {
    return this.logins.setUpAuthenticator(body.ticket);
  }

  @Post('login/second-factor')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: signedInSchema })
  async secondFactor(
    @Body({ schema: secondFactorSchema }) body: SecondFactor,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ) {
    const { deviceToken, tokens } = await this.logins.secondFactor(body, addressOf(request));
    const cookies = sessionCookies(tokens);
    if (deviceToken) {
      cookies.push(cookie(DEVICE_COOKIE, deviceToken, TRUSTED_DAYS * 86_400));
    }
    response.setHeader('Set-Cookie', cookies);
    return { status: 'signed_in' as const };
  }

  @Post('otp/request')
  @HttpCode(202)
  @ApiAcceptedResponse({ standardSchema: acceptedSchema })
  async requestCode(
    @Body({ schema: codeRequestSchema }) body: CodeRequest,
    @Req() request: HttpRequest,
  ) {
    await this.codeLogins.request(body, addressOf(request));
    return { status: 'accepted' as const };
  }

  @Post('otp/verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: signedInSchema })
  async verifyCode(
    @Body({ schema: codeVerifySchema }) body: CodeVerify,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ) {
    const tokens = await this.codeLogins.verify(body, addressOf(request));
    response.setHeader('Set-Cookie', sessionCookies(tokens));
    return { status: 'signed_in' as const };
  }

  @Post('password/forgot')
  @HttpCode(202)
  @ApiAcceptedResponse({ standardSchema: acceptedSchema })
  async forgot(
    @Body({ schema: forgotPasswordSchema }) body: { identifier: string },
    @Req() request: HttpRequest,
  ) {
    await this.resets.forgot(body.identifier, addressOf(request));
    return { status: 'accepted' as const };
  }

  @Post('password/reset')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: passwordChangedSchema })
  async reset(
    @Body({ schema: resetPasswordSchema }) body: ResetPassword,
    @Req() request: HttpRequest,
  ) {
    await this.resets.reset(body, addressOf(request));
    return { status: 'password_changed' as const };
  }
}
