import {
  Body, CanActivate, ConflictException, Controller, ExecutionContext, ForbiddenException, Get,
  HttpCode, Injectable, Logger, OnModuleInit, Post, UnauthorizedException, UseGuards,
  createParamDecorator,
} from '@nestjs/common';
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'crypto';
import { promisify } from 'util';
import jwt from 'jsonwebtoken';
import { PrismaService } from './prisma.service';
import { LoginDto, RegisterDto } from './dto';

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export type AuthUser = { id: number; email: string; name: string; role: 'GUEST' | 'ADMIN' };

/* ---------- passwords (scrypt, per-user random salt) ---------- */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/* ---------- tokens (JWT, HS256, 8 hours) ---------- */
function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is not configured');
  return s;
}

export function signToken(u: AuthUser): string {
  return jwt.sign({ email: u.email, name: u.name, role: u.role }, secret(), {
    subject: String(u.id),
    expiresIn: '8h',
  });
}

export function readToken(header?: string): AuthUser | null {
  if (!header || !header.startsWith('Bearer ')) return null;
  try {
    const p = jwt.verify(header.slice(7), secret()) as jwt.JwtPayload;
    return { id: Number(p.sub), email: p.email, name: p.name, role: p.role };
  } catch {
    return null;
  }
}

/* ---------- guards ---------- */
/** Requires a valid login token (any signed-in user). */
@Injectable()
export class AuthGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const user = readToken(req.headers['authorization']);
    if (!user) throw new UnauthorizedException('Please sign in');
    req.user = user;
    return true;
  }
}

/** Requires a signed-in user whose role is ADMIN. */
@Injectable()
export class AdminGuard extends AuthGuard {
  canActivate(ctx: ExecutionContext): boolean {
    super.canActivate(ctx);
    if (ctx.switchToHttp().getRequest().user.role !== 'ADMIN')
      throw new ForbiddenException('Admin access required');
    return true;
  }
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user,
);

/* ---------- service + controller ---------- */
@Injectable()
export class AuthService implements OnModuleInit {
  private readonly log = new Logger(AuthService.name);

  constructor(private prisma: PrismaService) {}

  /** Creates/updates the admin account from ADMIN_EMAIL + ADMIN_PASSWORD on startup. */
  async onModuleInit() {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password) {
      this.log.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set - no admin account will exist');
      return;
    }
    try {
      const passwordHash = await hashPassword(password);
      await this.prisma.customer.upsert({
        where: { email },
        update: { passwordHash, role: 'ADMIN' },
        create: { name: 'Administrator', email, passwordHash, role: 'ADMIN' },
      });
      this.log.log(`Admin account ready: ${email}`);
    } catch (e) {
      this.log.error(`Could not create admin account: ${(e as Error).message}`);
    }
  }

  private session(u: { id: number; name: string; email: string; role: 'GUEST' | 'ADMIN' }) {
    const user: AuthUser = { id: u.id, name: u.name, email: u.email, role: u.role };
    return { token: signToken(user), user };
  }

  async register(dto: RegisterDto) {
    const existing = await this.prisma.customer.findUnique({ where: { email: dto.email } });
    if (existing?.passwordHash) throw new ConflictException('An account with this email already exists');
    const passwordHash = await hashPassword(dto.password);
    // An email that only has old password-less bookings is claimed by the first person to register it.
    const user = existing
      ? await this.prisma.customer.update({ where: { id: existing.id }, data: { name: dto.name, passwordHash } })
      : await this.prisma.customer.create({ data: { name: dto.name, email: dto.email, passwordHash } });
    return this.session(user);
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.customer.findUnique({ where: { email: dto.email } });
    if (!user?.passwordHash || !(await verifyPassword(dto.password, user.passwordHash)))
      throw new UnauthorizedException('Invalid email or password');
    return this.session(user);
  }
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Post('register')
  register(@Body() dto: RegisterDto) { return this.auth.register(dto); }

  @Post('login') @HttpCode(200)
  login(@Body() dto: LoginDto) { return this.auth.login(dto); }

  @Get('me') @UseGuards(AuthGuard)
  me(@CurrentUser() user: AuthUser) { return user; }
}
