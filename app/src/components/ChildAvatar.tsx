import { cn } from '@/lib/utils'

/** Portrait de l'enfant : sa photo, ou à défaut l'initiale de son prénom. */
export default function ChildAvatar({ name, photo, className }: { name: string; photo?: string; className?: string }) {
  return photo
    ? <img src={photo} alt="" className={cn('size-14 shrink-0 rounded-full border object-cover', className)} />
    : (
      <span aria-hidden className={cn('flex size-14 shrink-0 items-center justify-center rounded-full border bg-brand/20 text-xl font-semibold uppercase', className)}>
        {name.trim().charAt(0) || '?'}
      </span>
    )
}
