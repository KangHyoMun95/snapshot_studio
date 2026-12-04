import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema } from '@snapshot/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';

const TEST_DB = process.env.TEST_DATABASE_URL;
const describeE2e = TEST_DB ? describe : describe.skip;

describeE2e('Auth + Presets (e2e)', () => {
  let app: INestApplication;
  let agent: ReturnType<typeof request.agent>;
  const email = `e2e-${Date.now()}@example.com`;
  const password = 'secret123';

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.JWT_SECRET = 'e2e-secret-e2e-secret-e2e-secret-123';
    process.env.WEB_ORIGIN = 'http://localhost:3000';
    // Import trễ: AppModule validate env ngay khi được nạp, mà CI/máy không có DB thì suite này bị skip.
    const { AppModule } = await import('../src/app.module');
    const { setupApp } = await import('../src/setup-app');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    setupApp(app);
    await app.init();
    agent = request.agent(app.getHttpServer());
  });

  afterAll(async () => {
    if (app) {
      await app
        .get(DataSource)
        .query('DELETE FROM users WHERE email LIKE $1', ['e2e-%@example.com']);
      await app.close();
    }
  });

  const preset = { snapId: 'excel-sheet-pc', snapVersion: 1, name: 'Mẫu A', data: { x: 1 } };

  it('chưa đăng nhập -> 401 theo apiErrorSchema', async () => {
    const res = await request(app.getHttpServer()).get('/presets').expect(401);
    expect(apiErrorSchema.safeParse(res.body).success).toBe(true);
  });

  it('register trả user (không có passwordHash) và set cookie httpOnly', async () => {
    const res = await agent
      .post('/auth/register')
      .send({ email, password, name: 'E2E' })
      .expect(201);
    expect(res.body.email).toBe(email);
    expect(res.body).not.toHaveProperty('passwordHash');
    expect(res.body).not.toHaveProperty('password_hash');
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly/i);
  });

  it('register trùng email -> 409', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: email.toUpperCase(), password, name: 'E2E' })
      .expect(409);
  });

  it('validation lỗi trả fieldErrors', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'bad', password: '1', name: '' })
      .expect(400);
    const parsed = apiErrorSchema.parse(res.body);
    expect(Object.keys(parsed.fieldErrors ?? {})).toEqual(
      expect.arrayContaining(['email', 'password', 'name']),
    );
  });

  it('logout rồi login lại, /auth/me hoạt động', async () => {
    await agent.post('/auth/logout').expect(204);
    await agent.get('/auth/me').expect(401);
    await agent.post('/auth/login').send({ email, password }).expect(200);
    const me = await agent.get('/auth/me').expect(200);
    expect(me.body.email).toBe(email);
  });

  it('sai mật khẩu -> 401', async () => {
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'nope-nope' })
      .expect(401);
  });

  it('CRUD preset + trùng tên 409', async () => {
    const created = await agent.post('/presets').send(preset).expect(201);
    const id = created.body.id as string;

    await agent.post('/presets').send(preset).expect(409);

    const list = await agent.get('/presets').query({ snapId: 'excel-sheet-pc' }).expect(200);
    expect(list.body.map((p: { id: string }) => p.id)).toContain(id);

    const updated = await agent
      .patch(`/presets/${id}`)
      .send({ name: 'Mẫu B', data: { x: 2 } })
      .expect(200);
    expect(updated.body.name).toBe('Mẫu B');
    expect(updated.body.data).toEqual({ x: 2 });

    await agent.get(`/presets/${id}`).expect(200);
    await agent.delete(`/presets/${id}`).expect(204);
    await agent.get(`/presets/${id}`).expect(404);
  });

  it('preset của người khác -> 404', async () => {
    const created = await agent
      .post('/presets')
      .send({ ...preset, name: 'Riêng tư' })
      .expect(201);
    const other = request.agent(app.getHttpServer());
    await other
      .post('/auth/register')
      .send({ email: `e2e-other-${Date.now()}@example.com`, password, name: 'Other' })
      .expect(201);
    await other.get(`/presets/${created.body.id}`).expect(404);
    await other.patch(`/presets/${created.body.id}`).send({ name: 'x' }).expect(404);
    await other.delete(`/presets/${created.body.id}`).expect(404);
  });

  it('data vượt giới hạn -> 400', async () => {
    const big = { s: 'x'.repeat(2 * 1024 * 1024 + 1) };
    await agent
      .post('/presets')
      .send({ ...preset, name: 'Big', data: big })
      .expect(400);
  });

  it('Swagger /docs có sẵn', async () => {
    await request(app.getHttpServer()).get('/docs-json').expect(200);
  });
});
