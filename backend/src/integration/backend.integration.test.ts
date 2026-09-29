import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { database } from '../persistence/database';

describe('OpsX Backend Integration', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef =
      await Test.createTestingModule({
        imports: [AppModule],
      }).compile();

    app = moduleRef.createNestApplication();

    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await database.end();
  });

  it('returns API health', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get('/health')
      .expect(200);

    expect(response.body.status).toBe('ok');
  });

  it('returns assurance results from PostgreSQL', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get('/assurance')
      .expect(200);

    expect(Array.isArray(response.body)).toBe(true);

    const ingestion =
      response.body.find(
        (item: any) =>
          item.checkType === 'INGESTION_USAGE',
      );

    expect(ingestion).toBeDefined();
  });

  it('returns troubleshooting guide', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get(
        '/troubleshooting/SOURCE_NOT_REPORTING',
      )
      .expect(200);

    expect(response.body.findingKey).toBe(
      'SOURCE_NOT_REPORTING',
    );

    expect(response.body.steps.length)
      .toBeGreaterThan(0);
  });

  it('returns 404 for unknown troubleshooting guide', async () => {
    await request(app.getHttpServer())
      .get(
        '/troubleshooting/DOES_NOT_EXIST',
      )
      .expect(404);
  });

  it('returns 400 for invalid impact UUID', async () => {
    await request(app.getHttpServer())
      .get('/impact/not-a-uuid')
      .expect(400);
  });

  it('calculates real dependency impact', async () => {
    const componentResult =
      await database.query(`
        SELECT id
        FROM managed_components
        WHERE name = 'VPN-01'
        LIMIT 1
      `);

    expect(componentResult.rows.length).toBe(1);

    const vpnId =
      componentResult.rows[0].id;

    const response = await request(
      app.getHttpServer(),
    )
      .get(`/impact/${vpnId}`)
      .expect(200);

    expect(response.body.source.name)
      .toBe('VPN-01');

    const affectedNames =
      response.body.affected.map(
        (component: any) =>
          component.name,
      );

    expect(affectedNames)
      .toContain('COLLECTOR-01');

    expect(affectedNames)
      .toContain('SERVER-04');
  });

  it('returns mapped operational event context', async () => {
    const response = await request(
      app.getHttpServer(),
    )
      .get('/operational-events')
      .expect(200);

    const indexingFailure =
      response.body.find(
        (event: any) =>
          event.externalCode ===
            'INDEXING_FAILURE' &&
          event.component?.name ===
            'COLLECTOR-01',
      );

    expect(indexingFailure)
      .toBeDefined();

    expect(indexingFailure.classification)
      .toBe('CRITICAL');

    expect(indexingFailure.impact)
      .toContain('/impact/');
  });
});
