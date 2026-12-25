import type { Response } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import type { Session } from './db.ts'

/** Remove a session's recording and poses from disk, plus its directory once empty. */
export function removeSessionFiles(session: Pick<Session, 'videoPath' | 'posesPath'>): void {
  for (const filePath of [session.videoPath, session.posesPath]) {
    if (filePath) fs.rmSync(filePath, { force: true })
  }

  const anyPath = session.videoPath || session.posesPath
  if (anyPath) {
    try { fs.rmdirSync(path.dirname(anyPath)) } catch { /* not empty or doesn't exist */ }
  }
}

/** Stream a media file. Express handles Range requests (206/416), HEAD and stream errors. */
export function sendMedia(res: Response, filePath: string, contentType: string): void {
  res.type(contentType)
  // dotfiles: DATA_DIR may live under a hidden directory, which sendFile refuses by default
  res.sendFile(path.resolve(filePath), { dotfiles: 'allow' })
}
