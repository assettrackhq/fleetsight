import { describe, expectTypeOf, it } from 'vitest';
import { call } from './client';
import type {
  Allowed,
  Answer,
  ApiError,
  Body,
  DevicePending,
  KeyMade,
  Params,
  Query,
  Status,
} from './schema';

describe('generated client projections', () => {
  it('pins the permission answer and each error status', () => {
    expectTypeOf<Answer<'/v1/users/allowed', 'get'>>().toEqualTypeOf<Allowed>();
    expectTypeOf<Answer<'/v1/users/allowed', 'get', 200>>().toEqualTypeOf<Allowed>();
    expectTypeOf<Answer<'/v1/users/allowed', 'get', 401>>().toEqualTypeOf<ApiError>();
    expectTypeOf<Answer<'/v1/users/allowed', 'get', 413>>().toEqualTypeOf<ApiError>();
    expectTypeOf<Status<'/v1/users/allowed', 'get'>>().toEqualTypeOf<200 | 401 | 413>();

    const answer: Allowed = { role: 'viewer', actions: [], allowed: [] };
    const refusal: Answer<'/v1/users/allowed', 'get', 401> = { error: 'Not signed in' };
    expectTypeOf(answer).toEqualTypeOf<Allowed>();
    expectTypeOf(refusal.error).toEqualTypeOf<string>();
  });

  it('keeps every declared successful response status in call and Answer', () => {
    expectTypeOf<Answer<'/v1/device/token', 'post'>>().toEqualTypeOf<KeyMade | DevicePending>();
    expectTypeOf<Answer<'/v1/device/token', 'post', 202>>().toEqualTypeOf<DevicePending>();
    const request = () =>
      call('https://fleet.example.com', 'post', '/v1/device/token', {
        body: { deviceCode: 'not-sent-in-this-type-test' },
      });
    expectTypeOf(request).returns.resolves.toEqualTypeOf<KeyMade | DevicePending>();
    const pending: DevicePending = { state: 'pending', interval: 5 };
    expectTypeOf(pending.state).toEqualTypeOf<'pending'>();
  });

  it('pins path, query and body projections to the same operations', () => {
    expectTypeOf<Params<'/v1/events/{id}', 'get'>>().toEqualTypeOf<{ id: string }>();
    expectTypeOf<Query<'/v1/events', 'get'>>().toMatchTypeOf<{
      review?: string;
      page?: string;
      pageSize?: string;
    }>();
    expectTypeOf<Body<'/v1/events/{id}/review', 'post'>>().toMatchTypeOf<{
      status?: 'new' | 'in_review' | 'action_needed' | 'done';
      assigneeId?: string | null;
      outcome?: string | null;
    }>();

    const params: Params<'/v1/events/{id}', 'get'> = { id: 'event-1' };
    const query: Query<'/v1/events', 'get'> = { review: 'new', page: '1' };
    const body: Body<'/v1/events/{id}/review', 'post'> = { status: 'new' };
    expectTypeOf(params.id).toEqualTypeOf<string>();
    expectTypeOf(query.review).toEqualTypeOf<string | undefined>();
    expectTypeOf(body.status).toEqualTypeOf<
      'new' | 'in_review' | 'action_needed' | 'done' | undefined
    >();
  });
});
