package api

import (
	"net"
	"net/http"

	"seuranta/internal/store"
)

// deviceReport : l'agent annonce son poste (au démarrage puis toutes les 5 min). L'adresse IP est
// celle vue par le serveur (réseau local) : on ne fait jamais confiance à une adresse déclarée.
func (s *Server) deviceReport(w http.ResponseWriter, r *http.Request, c store.Child) {
	var d store.Device
	if readJSON(r, &d) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		d.IP = host
	}
	s.noteDevice(c, d) // avant l'enregistrement : « nouveau poste » = signature encore inconnue
	if err := s.st.SaveDevice(c.ID, d); err != nil {
		if err == store.ErrBadDevice {
			fail(w, 400, err.Error())
			return
		}
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) listDevices(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	s.writeDevices(w, id)
}

func (s *Server) writeDevices(w http.ResponseWriter, childID int64) {
	list, err := s.st.Devices(childID)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, list)
}
