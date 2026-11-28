import { tr } from '@/lib/i18n'
/**
 * Réduit une photo choisie par l'utilisateur en un carré JPEG de `size` px (recadré au centre, « cover »), renvoyé
 * en data URL. Pourquoi : la photo est stockée dans la base et renvoyée à chaque liste d'enfants ; une photo de
 * téléphone (plusieurs Mo) ralentirait tout. À 160 px et qualité 0,8, elle pèse quelques Ko.
 */
export async function photoToDataUrl(file: File, size = 160): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error(tr('Ce fichier n’est pas une image', 'This file is not an image'))
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Image illisible') })
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Impossible de traiter l’image')
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.8)
}
