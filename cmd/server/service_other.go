//go:build !windows

package main

// Hors Windows : pas de service Windows ; le serveur se lance directement.

func runAsService(run func() int) int { return run() }

func serviceCommand(action, exe, addr string, tls bool) int { return 3 }
