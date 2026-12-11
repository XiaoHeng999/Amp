import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeEvents } from '../shared/event-feed'

void test('06.03 timeline sorts out of order events by sequence', () => {
  const events = [3, 1, 2].map(seq => ({ taskId: 't', seq, kind: 'step.changed', text: `reason ${seq}` }))
  assert.deepEqual(mergeEvents([], events).map(event => event.text), ['reason 1', 'reason 2', 'reason 3'])
})

void test('06.04 reconnect merges duplicate events once', () => {
  const event = (seq: number) => ({ taskId: 't', seq, kind: 'step.changed', text: `event ${seq}` })
  assert.deepEqual(mergeEvents([event(1)], [event(2), event(1), event(2)]).map(value => value.seq), [1, 2])
})
