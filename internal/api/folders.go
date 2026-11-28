package api

import "strings"

// Navigation dans les dossiers : le titre d'une fenêtre de l'Explorateur Windows est le nom du
// dossier ouvert (ou son chemin complet selon les réglages). Chaque changement de dossier est
// ajouté au journal d'activité — visible par l'enfant comme par ses parents (même transparence
// que pour les applis). Seul ce nom est conservé : ni fichiers, ni contenu.

const (
	explorerExe   = "explorer"
	maxFolderName = 120
)

// folderName nettoie un titre de fenêtre de l'Explorateur ; "" = ce n'est pas un dossier
// (bureau, fenêtre sans titre).
func folderName(title string) string {
	t := strings.TrimSpace(title)
	if t == "" || strings.EqualFold(t, "Program Manager") {
		return ""
	}
	if r := []rune(t); len(r) > maxFolderName {
		t = string(r[:maxFolderName]) + "…"
	}
	return t
}

// logFolders journalise les dossiers, sans répéter celui qui est déjà le dernier connu.
func (s *Server) logFolders(childID int64, folders []string) {
	for _, f := range folders {
		s.mu.Lock()
		same := s.lastFolder[childID] == f
		s.lastFolder[childID] = f
		s.mu.Unlock()
		if !same {
			_ = s.st.AddEvent(childID, "folder", "", f)
		}
	}
}
