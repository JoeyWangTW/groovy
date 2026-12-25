import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import request from 'supertest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let tmpDir: string
let app: typeof import('../../../server/app.ts').default
let db: typeof import('../../../server/db.ts')

const CONTENT = '0123456789abcdefghij' // 20 bytes

/** Every regular file under dir, recursively. */
function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name)
}

describe('media files on disk', () => {
  beforeEach(async () => {
    // Dot-prefixed directory: media must still be served from a hidden parent folder
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), '.groovy-media-'))
    vi.stubEnv('DATA_DIR', tmpDir)
    vi.stubEnv('DB_PATH', path.join(tmpDir, 'groovy.db'))
    // DATA_DIR is read at import time, so load the server after setting it
    vi.resetModules()
    app = (await import('../../../server/app.ts')).default
    db = await import('../../../server/db.ts')
  })

  afterEach(() => {
    db.closeDb()
    vi.unstubAllEnvs()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function createDance() {
    const videoPath = path.join(tmpDir, 'video.mp4')
    fs.writeFileSync(videoPath, CONTENT)
    const dance = db.createDance({ youtubeUrl: 'https://youtube.com/watch?v=t', title: 'T', status: 'complete' })
    return db.updateDance(dance.id, { videoPath })!
  }

  function uploadSession(danceId: number) {
    return request(app)
      .post('/api/sessions')
      .field('danceId', String(danceId))
      .field('score', '80')
      .field('rank', 'S')
      .attach('video', Buffer.from(CONTENT), 'rec.webm')
      .attach('poses', Buffer.from('[]'), 'poses.json')
  }

  it('deleting a dance removes the recordings of its sessions', async () => {
    const dance = createDance()
    const other = db.createDance({ youtubeUrl: 'https://youtube.com/watch?v=o', title: 'O', status: 'complete' })
    const doomed = await uploadSession(dance.id)
    const kept = await uploadSession(other.id)
    expect(fs.existsSync(doomed.body.videoPath)).toBe(true)

    expect((await request(app).delete(`/api/dances/${dance.id}`)).status).toBe(204)

    expect(fs.existsSync(path.dirname(doomed.body.videoPath))).toBe(false)
    expect(fs.existsSync(kept.body.videoPath)).toBe(true)
    expect(fs.existsSync(kept.body.posesPath)).toBe(true)
  })

  it('rejects a session for an unknown dance without keeping the upload', async () => {
    const res = await uploadSession(999)

    expect(res.status).toBe(404)
    expect(res.body.error).toContain('Dance not found')
    expect(filesUnder(path.join(tmpDir, 'sessions'))).toEqual([])
  })

  describe.each(['dances', 'sessions'])('Range requests on /api/%s/:id/video', (kind) => {
    async function get(range: string) {
      const dance = createDance()
      const id = kind === 'dances' ? dance.id : (await uploadSession(dance.id)).body.id
      return request(app).get(`/api/${kind}/${id}/video`).set('Range', range)
    }

    it('clamps an end past the file size', async () => {
      const res = await get('bytes=10-999')
      expect(res.status).toBe(206)
      expect(res.headers['content-range']).toBe('bytes 10-19/20')
      expect(res.headers['content-length']).toBe('10')
      expect(res.body.toString()).toBe('abcdefghij')
    })

    it('serves a suffix range', async () => {
      const res = await get('bytes=-5')
      expect(res.status).toBe(206)
      expect(res.headers['content-range']).toBe('bytes 15-19/20')
      expect(res.body.toString()).toBe('fghij')
    })

    it('answers 416 for a start past the file size', async () => {
      const res = await get('bytes=500-')
      expect(res.status).toBe(416)
      expect(res.headers['content-range']).toBe('bytes */20')
    })
  })
})
