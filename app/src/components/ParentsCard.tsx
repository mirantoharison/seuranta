import { useState } from 'react'
import { toast } from 'sonner'
import { Plus, Trash2, UserCog } from 'lucide-react'
import { Title } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, type ParentAccount } from '@/lib/api'
import { usePoll } from '@/lib/usePoll'
import { tr, lazy } from '@/lib/i18n'

const ROLES = lazy(() => ({ admin: tr('Administrateur', 'Administrator'), limited: tr('Limité', 'Limited') } as const))
const ROLE_HINT = lazy(() => ({ admin: tr('peut tout régler', 'can change everything'), limited: tr('répond aux demandes de temps, le reste en lecture seule', 'answers time requests, everything else read-only') } as const))

/**
 * Comptes parents : chacun a son code, et le journal des modifications dit qui a changé quoi.
 * Le parent principal (code créé à l'installation) ne peut ni être supprimé ni rétrogradé.
 */
export default function ParentsCard() {
  const who = usePoll(api.whoami, 0, [])
  const list = usePoll(api.parents, 0, [])
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [role, setRole] = useState<ParentAccount['role']>('limited')
  const isAdmin = who.data?.role === 'admin'

  const add = async () => {
    try { await api.addParent(name.trim(), pin, role); setAdding(false); list.reload() } catch (e) { toast.error((e as Error).message) }
  }
  const remove = async (p: ParentAccount) => {
    try { await api.deleteParent(p.id); list.reload() } catch (e) { toast.error((e as Error).message) }
  }

  return (
    <Card>
      <CardHeader>
        <Title icon={UserCog}>{tr('Comptes parents', 'Parent accounts')}</Title>
        <CardDescription>{tr('Chaque parent a son propre code. ', 'Each parent has their own code. ')}{isAdmin ? '' : tr('Seul un administrateur peut les gérer.', 'Only an administrator can manage them.')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
          {(list.data ?? []).map(p => (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <span className="flex-1 font-medium">{p.name}{p.name === who.data?.name && <span className="ml-2 text-muted-foreground">{tr('(toi)', '(you)')}</span>}</span>
              <span className="text-muted-foreground">{ROLES[p.role]}</span>
              {isAdmin && p.id !== 0 && <Button variant="ghost" size="icon-sm" aria-label={`Supprimer ${p.name}`} onClick={() => void remove(p)}><Trash2 /></Button>}
            </li>
          ))}
        </ul>
        {isAdmin && <Button variant="outline" onClick={() => { setName(''); setPin(''); setRole('limited'); setAdding(true) }}><Plus />{tr('Ajouter un parent', 'Add a parent')}</Button>}
      </CardContent>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <form onSubmit={e => { e.preventDefault(); if (name.trim() && pin.length >= 4) void add() }} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{tr('Ajouter un parent', 'Add a parent')}</DialogTitle>
              <DialogDescription>{tr('Il se connecte avec son propre code (4 caractères minimum), différent des autres.', 'They sign in with their own code (4 characters minimum), different from the others.')}</DialogDescription>
            </DialogHeader>
            <Input autoFocus value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder={tr('Nom', 'Name')} aria-label={tr('Nom', 'Name')} />
            <Input value={pin} type="password" autoComplete="new-password" onChange={e => setPin(e.target.value)} placeholder={tr('Code', 'Code')} aria-label={tr('Code', 'Code')} />
            <Select value={role} onValueChange={v => { if (v) setRole(v as ParentAccount['role']) }}>
              <SelectTrigger aria-label={tr('Rôle', 'Role')} className="w-full"><SelectValue>{ROLES[role]}</SelectValue></SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {(Object.keys(ROLES) as ParentAccount['role'][]).map(r => <SelectItem key={r} value={r}><span className="flex flex-col"><span>{ROLES[r]}</span><span className="text-muted-foreground">{ROLE_HINT[r]}</span></span></SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground">{ROLE_HINT[role][0].toUpperCase() + ROLE_HINT[role].slice(1)}.</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>{tr('Annuler', 'Cancel')}</Button>
              <Button type="submit" disabled={!name.trim() || pin.length < 4}>{tr('Ajouter', 'Add')}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
