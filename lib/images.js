import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HttpError } from './state.js'

const maxImageBytes = 8 * 1024 * 1024
const types = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

export function createImages(directory) {
  const location = join(directory, 'images')
  async function save(input) {
    const encoded = input?.data
    if (typeof encoded !== 'string' || !encoded || encoded.length > Math.ceil(maxImageBytes / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
      throw new HttpError(400, '请使用不超过 8 MB 的 PNG、JPEG、GIF 或 WebP 图片')
    }
    const bytes = Buffer.from(encoded, 'base64')
    const prefix = bytes.subarray(0, 12)
    let ext
    if (prefix.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') ext = 'png'
    else if (prefix.subarray(0, 3).toString('hex') === 'ffd8ff') ext = 'jpg'
    else if (['GIF87a', 'GIF89a'].includes(prefix.subarray(0, 6).toString('ascii'))) ext = 'gif'
    else if (prefix.subarray(0, 4).toString('ascii') === 'RIFF' && prefix.subarray(8).toString('ascii') === 'WEBP') ext = 'webp'
    if (!ext || bytes.length > maxImageBytes) throw new HttpError(400, '图片格式不支持或超过 8 MB')
    const id = createHash('sha256').update(bytes).digest('hex') + '.' + ext
    await mkdir(location, { recursive: true, mode: 0o700 })
    const temporary = join(location, '.' + randomUUID())
    try {
      await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 })
      await rename(temporary, join(location, id))
    } finally { await unlink(temporary).catch(() => {}) }
    return { id }
  }

  async function read(id, method) {
    const match = /^[a-f0-9]{64}\.(png|jpg|gif|webp)$/.exec(id)
    if (!match) throw new HttpError(404, '图片不存在')
    try {
      const bytes = await readFile(join(location, id))
      return new Response(method === 'HEAD' ? null : bytes, {
        headers: { 'content-type': types[match[1]], 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' }
      })
    } catch (error) {
      if (error.code === 'ENOENT') throw new HttpError(404, '图片不存在')
      throw error
    }
  }
  return { save, read }
}
