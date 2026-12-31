import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutClosedAnswers } from './openapi-rules.mjs';

const closed = () => ({ type: 'object', properties: { id: {} }, additionalProperties: false });
const document = () => ({
  paths: { '/x': { post: { requestBody: closed(), responses: { 200: { schema: closed() } } } } },
  components: { schemas: { Problem: closed() } },
});

test('opens the answers and nothing else', () => {
  const before = document();
  const { post } = withoutClosedAnswers(before).paths['/x'];

  assert.deepEqual(post.responses[200].schema, { type: 'object', properties: { id: {} } });
  assert.deepEqual(post.requestBody, closed());
  assert.deepEqual(before, document());
});
