const API = import.meta.env.VITE_API_URL || 'http://localhost:3000'

export const ISU_PATH = '/isu'

export function mapLocation(pathname) {
  const isIsu = pathname === ISU_PATH || pathname.startsWith(`${ISU_PATH}/`)
  const basePath = isIsu ? ISU_PATH : ''
  const match = pathname.slice(basePath.length).match(/^\/rooms\/([1-6])\/([1-9]\d{0,9})\/?$/)
  return {
    basePath,
    room: match ? { floor: Number(match[1]), id: Number(match[2]) } : null,
  }
}

export function roomPath(floor, id) {
  return `/rooms/${floor}/${id}`
}

export function roomImageUrl(floor, { room_id, image_version }) {
  if (!image_version) return null
  return `${API}/api${roomPath(floor, room_id)}/image?v=${encodeURIComponent(image_version)}`
}
