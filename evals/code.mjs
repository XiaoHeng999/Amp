import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function gradeCode(id, path, work) {
  if (id === 'C06') {
    const input = join(work, 'sample file.txt')
    writeFileSync(input, 'abc')
    const invoke = (file) => spawnSync(process.execPath, [path, file], { encoding: 'utf8', timeout: 3000 })
    assert.equal(invoke(input).stdout, 'abc')
    assert.notEqual(invoke(input + '.missing').status, 0)
    return
  }
  const fn = createRequire(import.meta.url)(path)
  switch (id) {
    case 'C01':
      assert.deepEqual([fn(-3, 1), fn(0, 5), fn(2, 3)], [-2, 5, 5])
      break
    case 'C02':
      assert.deepEqual([fn([]), fn([10, 2, 2])], [[], [2, 2, 10]])
      break
    case 'C03':
      assert.deepEqual([fn([], 0, 2), fn([1, 2], 0, 2), fn([1, 2, 3], 1, 2)], [[], [1, 2], [3]])
      break
    case 'C04':
      assert.deepEqual([fn({ old: 1 }), fn({ value: 0 })], [{ value: 1 }, { value: 0 }])
      break
    case 'C07':
      assert.deepEqual([fn.add(-2, 3), fn.sub(3, 4)], [1, -1])
      break
    case 'X03':
      assert.deepEqual(
        [
          fn([
            [1, 2],
            [3, 4],
          ]),
          fn([[1], [5, 6]]),
        ],
        [10, 12],
      )
      break
    default:
      assert.fail('missing grader')
  }
}
