import { ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { AdminGuard, AuthGuard, AuthService, hashPassword, readToken, signToken, verifyPassword } from './auth';

const ctx = (authorization?: string) => {
  const req: any = { headers: authorization ? { authorization } : {} };
  return { req, ctx: { switchToHttp: () => ({ getRequest: () => req }) } as any };
};
const bearer = (role: 'GUEST' | 'ADMIN') =>
  `Bearer ${signToken({ id: 3, email: 'a@b.co', name: 'A', role })}`;

beforeAll(() => { process.env.JWT_SECRET = 'test-secret'; });

describe('passwords', () => {
  it('hashes with a random salt and verifies correctly', async () => {
    const a = await hashPassword('correct horse');
    const b = await hashPassword('correct horse');
    expect(a).not.toEqual(b);
    expect(a).not.toContain('correct horse');
    await expect(verifyPassword('correct horse', a)).resolves.toBe(true);
    await expect(verifyPassword('wrong', a)).resolves.toBe(false);
    await expect(verifyPassword('x', 'garbage')).resolves.toBe(false);
  });
});

describe('tokens and guards', () => {
  it('round-trips a user through a token and rejects tampering', () => {
    const t = signToken({ id: 3, email: 'a@b.co', name: 'A', role: 'GUEST' });
    expect(readToken(`Bearer ${t}`)).toEqual({ id: 3, email: 'a@b.co', name: 'A', role: 'GUEST' });
    expect(readToken(`Bearer ${t}x`)).toBeNull();
    expect(readToken(undefined)).toBeNull();
    expect(readToken('Basic abc')).toBeNull();
  });

  it('AuthGuard: 401 without a token, passes and sets req.user with one', () => {
    expect(() => new AuthGuard().canActivate(ctx().ctx)).toThrow(UnauthorizedException);
    const c = ctx(bearer('GUEST'));
    expect(new AuthGuard().canActivate(c.ctx)).toBe(true);
    expect(c.req.user.id).toBe(3);
  });

  it('AdminGuard: 401 anonymous, 403 for guests, ok for admins', () => {
    expect(() => new AdminGuard().canActivate(ctx().ctx)).toThrow(UnauthorizedException);
    expect(() => new AdminGuard().canActivate(ctx(bearer('GUEST')).ctx)).toThrow(ForbiddenException);
    expect(new AdminGuard().canActivate(ctx(bearer('ADMIN')).ctx)).toBe(true);
  });
});

describe('AuthService', () => {
  const setup = (existing: any = null) => {
    const prisma: any = {
      customer: {
        findUnique: jest.fn().mockResolvedValue(existing),
        create: jest.fn(async ({ data }: any) => ({ id: 1, role: 'GUEST', ...data })),
        update: jest.fn(async ({ data }: any) => ({ id: 1, email: 'a@b.co', role: 'GUEST', ...data })),
        upsert: jest.fn().mockResolvedValue({}),
      },
    };
    return { svc: new AuthService(prisma), prisma };
  };

  it('register stores a hash (never the password) and returns a token without the hash', async () => {
    const { svc, prisma } = setup();
    const res = await svc.register({ name: 'A', email: 'a@b.co', password: 'password1' });
    expect(prisma.customer.create.mock.calls[0][0].data.passwordHash).not.toContain('password1');
    expect(res.user).toEqual({ id: 1, name: 'A', email: 'a@b.co', role: 'GUEST' });
    expect(readToken(`Bearer ${res.token}`)?.id).toBe(1);
  });

  it('register rejects an email that already has an account (409)', async () => {
    const { svc } = setup({ id: 1, passwordHash: 'x:y' });
    await expect(svc.register({ name: 'A', email: 'a@b.co', password: 'password1' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('login succeeds with the right password and gives the same generic 401 otherwise', async () => {
    const hash = await hashPassword('password1');
    const row = { id: 1, name: 'A', email: 'a@b.co', role: 'GUEST', passwordHash: hash };
    await expect(setup(row).svc.login({ email: 'a@b.co', password: 'password1' })).resolves.toHaveProperty('token');
    await expect(setup(row).svc.login({ email: 'a@b.co', password: 'nope' })).rejects.toThrow('Invalid email or password');
    await expect(setup(null).svc.login({ email: 'x@b.co', password: 'password1' })).rejects.toThrow('Invalid email or password');
  });

  it('seeds the admin account from ADMIN_EMAIL / ADMIN_PASSWORD', async () => {
    process.env.ADMIN_EMAIL = 'Admin@Hotel.com'; process.env.ADMIN_PASSWORD = 'secret-pass';
    const { svc, prisma } = setup();
    await svc.onModuleInit();
    const arg = prisma.customer.upsert.mock.calls[0][0];
    expect(arg.where.email).toBe('admin@hotel.com');
    expect(arg.create.role).toBe('ADMIN');
    delete process.env.ADMIN_EMAIL; delete process.env.ADMIN_PASSWORD;
  });
});
