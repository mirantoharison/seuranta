//go:build windows

package main

// applyMute coupe le son des applis demandées par le serveur et rétablit celui des applis dont NOUS l'avions coupé et
// qui ne sont plus concernées (limite relevée, nouveau jour). Appelé à chaque réponse, même vide : c'est ainsi que le
// son revient. Les sessions audio ouvertes entre-temps sont recouvertes à chaque appel.
func (a *agent) applyMute(names []string) {
	if a.muted == nil {
		a.muted = map[string]bool{}
	}
	want := map[string]bool{}
	for _, n := range names {
		want[n] = true
	}
	change := map[string]bool{}
	for n := range a.muted {
		if !want[n] {
			change[n] = false // à rétablir
			delete(a.muted, n)
		}
	}
	for n := range want {
		change[n] = true
		a.muted[n] = true
	}
	setMuted(change)
}
