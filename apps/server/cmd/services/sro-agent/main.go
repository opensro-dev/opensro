/*
===========================================================================

main.go - sro-agent, the global Agent/Login control-plane process

Reads its configuration from the environment Nomad renders, builds the
Agent server and serves it until a termination signal.

===========================================================================
*/
// Command sro-agent runs the global Agent/Login control-plane process.
package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/agent/bugreport"
	"opensro.online/server/internal/agent/server"
	"opensro.online/server/internal/cluster/shard"
	"opensro.online/server/internal/config"
	"opensro.online/server/internal/platform/history"
	"opensro.online/server/internal/platform/logging"
	"opensro.online/server/internal/platform/readiness"
	"opensro.online/server/internal/platform/vpnblock"
	"opensro.online/server/internal/security/auth"
	"opensro.online/server/internal/security/workload"
)

const (
	// envAccountsPath names the optional seed catalog (accounts.go).
	envAccountsPath       = "SRO_AGENT_ACCOUNTS_PATH"
	envSessionKeyRingPath = "SRO_AGENT_SESSION_KEYRING_PATH"
	envNomadIssuer        = "SRO_NOMAD_IDENTITY_ISSUER"
	envNomadJWKS          = "SRO_NOMAD_JWKS_URL"
	envNomadNamespace     = "SRO_NOMAD_NAMESPACE"
	envAgentAddr          = "SRO_AGENT_API_ADDR"
	envPrivateNetwork     = "SRO_AGENT_PRIVATE_NETWORK"
	envOrigins            = "SRO_AGENT_ALLOWED_ORIGINS"
	envDirectoryPath      = "SRO_AGENT_DIRECTORY_STATE_PATH"
	defaultDirectoryPath  = ".state/agent/shard-leases.json"
)

/*
================
main
================
*/
func main() {
	logging.InstallFormat()
	config.Initialize()
	logging.Init()

	root, stopSignals := signal.NotifyContext(
		context.Background(),
		os.Interrupt,
		syscall.SIGTERM,
	)
	defer stopSignals()

	catalog, catalogPath, err := shard.LoadFromEnv()
	if err != nil {
		log.Fatalf("agent: shard catalog %s: %v", catalogPath, err)
	}
	directoryPath := strings.TrimSpace(os.Getenv(envDirectoryPath))
	if directoryPath == "" {
		directoryPath = defaultDirectoryPath
	}
	directory, err := shard.NewPersistentDirectory(
		catalog,
		shard.DefaultLeaseTTL,
		directoryPath,
	)
	if err != nil {
		log.Fatalf("agent: shard directory: %v", err)
	}
	accounts, err := openAccountAuthority()
	if err != nil {
		log.Fatalf("agent: accounts: %v", err)
	}
	defer accounts.Close()
	sessionSigner, err := auth.NewAgentSessionSigner(
		strings.TrimSpace(os.Getenv(envSessionKeyRingPath)),
	)
	if err != nil {
		log.Fatalf("agent: session signing keys: %v", err)
	}
	controlVerifier, err := workload.NewNomadWorkloadIdentityVerifier(
		os.Getenv(envNomadIssuer),
		os.Getenv(envNomadJWKS),
		nil,
	)
	if err != nil {
		log.Fatalf("agent: Nomad workload identity: %v", err)
	}
	nomadNamespace := strings.TrimSpace(os.Getenv(envNomadNamespace))
	if nomadNamespace == "" {
		log.Fatalf("agent: %s is required", envNomadNamespace)
	}
	bugReports, err := openBugReports()
	if err != nil {
		log.Fatalf("agent: bug reports: %v", err)
	}
	ready := readiness.NewGate()
	journal, err := history.Open(filepath.Join(filepath.Dir(directoryPath), "history.sqlite"), "agent", "", history.Build())
	if err != nil {
		log.Fatalf("agent: operator history: %v", err)
	}
	defer journal.Close()
	log.AddHook(journal)
	historyHandler, err := history.OperatorHandler(journal, filepath.Join(filepath.Dir(directoryPath), "operator-token"))
	if err != nil {
		log.Fatalf("agent: history reader: %v", err)
	}
	loginSourceKey, err := openLoginSourceKey(filepath.Dir(directoryPath))
	if err != nil {
		log.Fatalf("agent: login source key: %v", err)
	}
	vpnConfig, err := vpnblock.ConfigFromEnv(os.Getenv)
	if err != nil {
		log.Fatalf("agent: %v", err)
	}
	vpnList, err := vpnblock.Load(vpnConfig)
	if err != nil {
		log.Fatalf("agent: %v", err)
	}
	var addressRefused func(string) bool
	if vpnList != nil {
		// Port-only, not native: the SRO_VPN_BLOCK lists at login.
		addressRefused = vpnList.Refuses
		blocked, allowed := vpnList.Counts()
		log.Infof("agent: VPN and proxy lists armed, mode %s: %d blocked ranges, %d allowed (%s, port-only, not native)",
			vpnList.Mode(), blocked, allowed, vpnblock.EnvMode)
		go func() {
			ticker := time.NewTicker(vpnblock.ReloadInterval)
			defer ticker.Stop()
			vpnList.Run(root, ticker.C)
		}()
	}
	server, err := agentserver.New(agentserver.Config{
		History: journal, HistoryHandler: historyHandler,
		Accounts:                accounts,
		Catalog:                 catalog,
		Directory:               directory,
		SessionSigner:           sessionSigner,
		MaintenanceMessage:      agentapi.MaintenanceMessageFromEnv(),
		MaintenanceGatePath:     strings.TrimSpace(os.Getenv(agentapi.EnvMaintenanceGate)),
		ComingSoonShards:        agentapi.ComingSoonShardsFromEnv(),
		ControlIdentityVerifier: controlVerifier,
		ControlNamespace:        nomadNamespace,
		AllowedOrigins:          splitCSV(os.Getenv(envOrigins)),
		Readiness:               ready,
		BugReports:              bugReports,
		LoginSourceKey:          loginSourceKey,
		AddressRefused:          addressRefused,
	})
	if err != nil {
		log.Fatalf("agent: construction: %v", err)
	}

	addr := strings.TrimSpace(os.Getenv(envAgentAddr))
	if addr == "" {
		addr = agentapi.DefaultAddr
	}
	privateNetwork := os.Getenv(envPrivateNetwork) == "1"
	if !agentListenAllowed(addr, privateNetwork) {
		log.Fatalf(
			"agent: %s must be loopback unless %s=1 acknowledges a private network behind a TLS edge",
			envAgentAddr,
			envPrivateNetwork,
		)
	}
	if !loopbackAddress(addr) {
		log.Warnf(
			"agent: private-network listener %s; never publish this plaintext port directly",
			addr,
		)
	}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("agent: listen %s: %v", addr, err)
	}
	httpServer := &http.Server{
		Addr:              addr,
		Handler:           server.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	// One slot per listener, so neither goroutine blocks on a failure.
	serveErrors := make(chan error, 2)
	go func() {
		serveErrors <- httpServer.Serve(listener)
	}()
	provisioningServer, _, err := startProvisioning(accounts, serveErrors)
	if err != nil {
		log.Fatalf("agent: account provisioning: %v", err)
	}
	ready.Open()
	log.Infof(
		"agent: serving %d account(s) and %d shard definition(s) on http://%s",
		accounts.Len(),
		len(catalog.Definitions()),
		listener.Addr(),
	)

	var serveError error
	select {
	case <-root.Done():
		log.Info("agent: termination signal received")
	case err := <-serveErrors:
		if !errors.Is(err, http.ErrServerClosed) {
			log.Errorf("agent: listener failed: %v", err)
			serveError = err
		}
	}
	ready.Close()
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	if err := httpServer.Shutdown(shutdown); err != nil {
		log.Errorf("agent: shutdown: %v", err)
		if serveError == nil {
			serveError = err
		}
	}
	if provisioningServer != nil {
		if err := provisioningServer.Shutdown(shutdown); err != nil {
			log.Errorf("agent: provisioning shutdown: %v", err)
		}
	}
	cancel()
	if serveError != nil {
		// os.Exit skips deferred calls; close the account database first.
		_ = accounts.Close()
		os.Exit(1)
	}
}

/*
================
openBugReports

The four SRO_BUG_REPORT_* variables. Anything missing or invalid leaves
bug reports off with a warning; it never stops the Agent.
================
*/
func openBugReports() (*bugreport.Service, error) {
	config, warnings := bugreport.LoadConfig(os.Getenv)
	for _, warning := range warnings {
		log.Warnf("agent: %s", warning)
	}
	if !config.Enabled() {
		log.Infof(
			"agent: bug reports disabled (no valid %s or %s)",
			bugreport.EnvDiscordWebhook,
			bugreport.EnvDirectory,
		)
		return nil, nil
	}
	service, err := bugreport.New(config, nil, nil)
	if err != nil {
		return nil, err
	}
	log.Infof(
		"agent: bug reports enabled (discord %t, directory %q, replay default %t, max %d bytes)",
		config.WebhookURL != "",
		config.Directory,
		config.ReplayDefault,
		config.MaxBytes,
	)
	return service, nil
}

/*
================
agentListenAllowed
================
*/
func agentListenAllowed(address string, privateNetwork bool) bool {
	return loopbackAddress(address) || privateNetwork
}

/*
================
loopbackAddress
================
*/
func loopbackAddress(address string) bool {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	if ip != nil {
		return ip.IsLoopback()
	}
	return strings.EqualFold(host, "localhost")
}

/*
================
splitCSV
================
*/
func splitCSV(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return agentapi.DefaultAllowedOrigins()
	}
	var values []string
	for _, part := range strings.Split(raw, ",") {
		if value := strings.TrimSpace(part); value != "" {
			values = append(values, value)
		}
	}
	return values
}
