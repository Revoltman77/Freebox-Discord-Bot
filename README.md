# 📡 FreeBot — Freebox OS Vision, Smart Updater & Minecraft Port Orchestrator

[![Node.js](https://img.shields.io/badge/Node.js-22.13%2B%20%7C%2024%20LTS-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Discord.js](https://img.shields.io/badge/discord.js-v14%20Components%20V2-5865F2?logo=discord&logoColor=white)](https://discord.js.org/)
[![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite%20WAL-003B57?logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)

**FreeBot** est un bot Discord **open-source** ultra-complet conçu pour piloter, surveiller et automatiser votre **Freebox Server** (Ultra, Delta, Pop, Révolution, One, Mini 4K) directement depuis Discord avec l'interface native **Components V2 (`IsComponentsV2`)**, des **graphiques HD 1440px**, une base de données **SQLite intégrée**, un **moteur de mise à jour firmware intelligent** et un **orchestrateur automatique de ports Minecraft (MinePanel ↔ Freebox)**.

---

## ✨ Fonctionnalités clés

### 🖥️ Vision complète de votre Freebox sur Discord
- **Tableau de bord en temps réel (`/freebox status`)** : modèle, version firmware (+ badge de mise à jour), IPv4/IPv6, débits live ↓/↑, volume téléchargé/uploadé du jour, puissance optique Fibre SFP (dBm), températures CPU/Disque/Carte, RPM ventilateur, appareils actifs, stockage NVMe/HDD, VMs et téléchargements.
- **Inspecteur de configuration complète (`/freebox config`)** : navigation interactive par onglets (Synthèse, Système & Capteurs, WAN/Fibre/Switch, Wi-Fi 6E/7 & Radios, DHCP & Baux statiques, Redirections NAT & DMZ, Stockage & VMs, VPN & Freebox Downloader).
- **Appareils LAN & Top Consommateurs (`/freebox devices`)** : liste paginée filtrable (`Actifs`, `Wi-Fi`, `Ethernet`, `Tous`) triée par consommation du jour, avec adresse IP, bande Wi-Fi (`2.4G`/`5G`/`6G`), force du signal en `dBm` et volume journalier.
- **Panneaux Live Persistants (`/freebox panel`)** : déployez un tableau de bord Components V2 dans un salon Discord qui s'auto-actualise toutes les 2 minutes et survit aux redémarrages.
- **Administration sécurisée (`/freebox admin`, `/freebox ports`)** : activation/coupure du Wi-Fi, création/activation/suppression de règles NAT, démarrage/arrêt de VMs Freebox, Wake-on-LAN (autocomplétion des machines LAN) et redémarrage Freebox avec confirmation.

### 📊 Graphiques HD 1440px & Résumé Quotidien du Trafic
Tous les graphiques sont rendus localement en **PNG 1440px haute définition** via SVG + `sharp` (aucun service tiers requis) et alimentés par **SQLite** + l'historique **RRD natif** de la Freebox :
- **📈 Débit Download / Upload** (`/freebox graph debit [1h|6h|24h|7j|30j]`) : courbes lissées DL/UL, pics, moyennes et volumes en Go.
- **🌡️ Températures & Ventilateur** (`/freebox graph temp [1h|6h|24h|7j]`) : sondes CPU, disque/NVMe, carte mère + vitesse ventilateur (RPM) et indicateur de santé thermique.
- **📊 Volume & Top Machines** (`/freebox graph trafic [24h|7j|30j]`) : histogramme journalier DL/UL + classement des appareils les plus consommateurs.
- **🗺️ Topologie Réseau** (`/freebox graph reseau`) : répartition Ethernet / Wi-Fi 6G / 5G / 2.4G, barres de signal Wi-Fi (dBm) et état des ports du switch Ethernet.
- **🗞️ Rapport Quotidien Automatique (`/freebox rapport`)** : envoyé automatiquement chaque soir (par défaut `23:55`) avec une **infographie HD 1440px** résumant les Go téléchargés et uploadés, la courbe 24h, le **Top 10 des machines consommatrices** et le trafic par **port Ethernet du switch** (pour couvrir aussi les équipements filaires derrière switchs/répéteurs).

### 🛡️ Vérification Firmware 2x/jour & Mise à jour Auto en Fenêtre Calme
- **Contrôle matin & soir** (par défaut `08:30` et `20:30`, configurable via `/freebox setup`) combinant :
  1. Le flux RSS officiel des firmwares Freebox Server (`dev.freebox.fr`, filtré automatiquement sur le modèle de votre box).
  2. L'état natif de l'API Freebox OS (`/update/`).
- **Alerte Discord instantanée** (salon configuré + message privé au propriétaire) avec résumé du changelog, lien officiel et boutons rapides : **Mettre à jour maintenant**, **Auto-Update ON/OFF**, **Reporter 24h**, **Ignorer cette version**.
- **Moteur Fenêtre Calme Intelligent** : lorsque la mise à jour automatique est activée, FreeBot attend que **toutes** ces conditions soient réunies pendant plusieurs minutes consécutives :
  - Débit WAN combiné inférieur au seuil configuré (défaut `512 Ko/s` ≈ `4 Mbps`).
  - Nombre d'appareils actifs au plus bas (seuil manuel ou **calculé dynamiquement sur le quartile le plus bas des 14 derniers jours** en base SQLite !).
  - **0 joueur connecté** sur vos serveurs Minecraft (si MinePanel est activé).
  - **0 téléchargement actif** sur le Freebox Downloader.
  - Plage horaire calme (défaut `02:00–06:30`, ou hors plage uniquement si trafic quasi nul et nombre minimal d'appareils atteint).
- **Compte à rebours de sécurité (2 min)** avec bouton **🛑 Annuler le redémarrage** avant l'envoi de `POST /system/reboot/`, puis surveillance du retour en ligne et confirmation de la nouvelle version installée !

### 🧱 Orchestration Avancée des Ports Minecraft (MinePanel ↔ Freebox) *(Optionnel)*
Si `MINEPANEL_URL`, `MINEPANEL_API_TOKEN` et `MC_TARGET_LAN_IP` sont configurés, FreeBot remplace avantageusement un script de redirection basique :
- **Ouverture / fermeture dynamique** toutes les 20s : les ports TCP de chaque serveur Minecraft et le port `mc-router` (`25565`) sont ouverts uniquement quand au moins un serveur tourne, puis refermés automatiquement pour une sécurité maximale.
- **Ports supplémentaires liés (`/mcports extra`)** : associez des ports **UDP/TCP** additionnels à un serveur (Simple Voice Chat `24454/UDP`, Geyser Bedrock `19132/UDP`, BlueMap/Dynmap) — ils s'ouvrent et se ferment automatiquement avec leur serveur parent.
- **Auto-Stop intelligent & Protection (`/mcports lock`)** : arrête proprement un serveur vide après N minutes (défaut 15 min) avec possibilité de poser un verrou anti-auto-stop temporaire ou permanent.
- **Dashboard Web intégré (`http://<ip>:8085`)** : interface sombre temps réel avec KPIs Freebox, gestion manuelle des ports, logs et endpoint `/health` Docker.

### 🔒 Sécurité & Restriction par Serveur Discord
- **`ALLOWED_GUILD_IDS`** : restreint strictement le bot aux serveurs Discord autorisés. Au démarrage et à chaque invitation (`guildCreate`), FreeBot **quitte automatiquement** tout serveur non autorisé.
- **`ADMIN_USER_IDS` + permission `Administrator`** : toutes les actions sensibles (reboot, firmware, NAT, Wi-Fi, VMs, setup, verrous MC) sont protégées côté serveur.

---

## 💬 Liste des Commandes Slash

### Commandes `/freebox`
| Commande | Description |
| --- | --- |
| `/freebox status` | Tableau de bord temps réel complet avec boutons d'action rapides |
| `/freebox config [section]` | Configuration détaillée par onglets (Système, Fibre, Wi-Fi, DHCP, NAT, Disques, VMs, VPN) |
| `/freebox devices [filtre]` | Appareils LAN actifs / Wi-Fi / Ethernet / Tous avec signal dBm et consommation du jour |
| `/freebox graph <type> [periode]` | Graphique HD 1440px : `debit`, `temp`, `trafic`, `reseau` (`1h`, `6h`, `24h`, `7j`, `30j`) |
| `/freebox rapport [date]` | Infographie & résumé quotidien du trafic (`YYYY-MM-DD`, `hier` ou aujourd'hui) |
| `/freebox update [action]` | Vérification firmware, historique, toggle auto-update fenêtre calme, reboot ou annulation |
| `/freebox ports <action>` | Lister, activer, désactiver, créer ou supprimer une règle de redirection NAT *(Admin)* |
| `/freebox admin <action> [cible]` | Wi-Fi ON/OFF, Wake-on-LAN, Start/Stop VM Freebox, Reboot Freebox *(Admin)* |
| `/freebox panel <type>` | Déployer un panneau live auto-actualisé (`overview` ou `mc-ports`) *(Admin)* |
| `/freebox setup [...]` | Configurer salons d'alertes/rapports, horaires firmware, fenêtre calme et délai MC *(Admin)* |

### Commandes `/mcports` *(si MinePanel est configuré)*
| Commande | Description |
| --- | --- |
| `/mcports status` | État en temps réel des serveurs MinePanel, joueurs, minuteurs auto-stop et ports Freebox |
| `/mcports sync` | Forcer immédiatement la synchronisation MinePanel ↔ Freebox |
| `/mcports toggle <port> <etat> [proto] [verrou_minutes]` | Ouvrir/fermer un port manuellement avec verrouillage temporaire optionnel *(Admin)* |
| `/mcports extra <list\|add\|remove> [...]` | Lier/retirer des ports UDP/TCP additionnels (VoiceChat, Geyser, Dynmap…) *(Admin)* |
| `/mcports lock <serveur> <protect\|unlock> [duree]` | Protéger un serveur contre l'auto-stop ou rétablir le mode auto *(Admin)* |
| `/mcports history` | Consulter l'historique SQLite des ouvertures/fermetures et auto-stops |

---

## 🚀 Installation & Démarrage rapide

### Prérequis
- **Node.js 22.13+** (recommandé : **Node.js 24 LTS**) ou **Docker / Dokploy**
- Une **Freebox Server** accessible sur votre réseau local (`http://mafreebox.freebox.fr` ou `http://192.168.1.254`)
- Un **Bot Discord** créé sur le [Discord Developer Portal](https://discord.com/developers/applications) *(aucun Privileged Intent requis !)*

### 1. Cloner & installer
```bash
git clone https://github.com/Revoltman77/Freebox-Discord-Bot.git
cd Freebox-Discord-Bot
npm install
cp .env.example .env
```

### 2. Appairer votre Freebox (10 secondes)
Lancez l'assistant d'appairage depuis une machine sur le même réseau local que votre Freebox :
```bash
npm run pair
```
Validez l'autorisation sur l'écran LCD de la Freebox (flèche droite ✅), puis copiez le `FREEBOX_APP_TOKEN` affiché dans votre fichier `.env`.

> **Important :** Dans **Freebox OS** → *Paramètres de la Freebox* → *Gestion des accès* → *Applications*, accordez à l'application le droit **« Modification des réglages de la Freebox »** afin d'autoriser les redirections de ports, le contrôle Wi-Fi/VM et les redémarrages de mise à jour.

### 3. Lancer en local ou via Docker
```bash
# Développement
npm run dev

# Production (compilation TypeScript)
npm run build
npm start

# Docker Compose
docker compose up -d --build
```

### 4. Déploiement sur Dokploy
1. Créez une nouvelle **Application** (Source : GitHub → `Freebox-Discord-Bot`, Build Type : **Dockerfile**).
2. Ajoutez un **Volume persistant** monté sur `/app/data` (pour conserver la base SQLite `freebot.sqlite` et l'historique de trafic).
3. Configurez vos variables d'environnement à partir de [`.env.example`](.env.example).
4. *(Optionnel)* Exposez le port `8080` (ex. `8085:8080`) pour accéder au tableau de bord web et au healthcheck `/health`.

---

## 🏗️ Architecture

```text
src/
├── config.ts                  # Validation & parsing .env
├── index.ts                   # Point d'entrée, garde-fou guildes, wiring notifications
├── freebox/
│   ├── client.ts              # Client Freebox OS API (auto-détection v8–v16+, HMAC-SHA1)
│   └── types.ts               # Types complets système, FTTH, LAN, Switch, Wi-Fi, NAT, VM, RRD
├── minepanel/
│   └── client.ts              # Client REST MinePanel (optionnel)
├── storage/
│   ├── db.ts                  # Base SQLite (node:sqlite WAL) : WAN, appareils, switch, firmware, ports
│   └── runtimeSettings.ts     # Configuration dynamique modifiable en direct via /freebox setup
├── services/
│   ├── telemetry.ts           # Collecteur 60s (débit, appareils, switch, sondes, fibre)
│   ├── firmwareUpdater.ts     # Vérification RSS + API 2x/j & moteur fenêtre calme auto-update
│   ├── mcPortSync.ts          # Synchronisation MinePanel ↔ Freebox + ports extras + auto-stop
│   ├── graphService.ts        # Agrégation RRD Freebox + SQLite pour graphiques & rapports
│   ├── dailyReport.ts         # Planificateur du résumé quotidien automatique
│   └── panelRefresher.ts      # Auto-actualisation des panneaux Discord persistants
├── charts/
│   └── renderer.ts            # Moteur SVG → PNG 1440px HD (sharp)
├── ui/
│   └── componentsV2.ts        # Constructeurs natifs Discord.js v14 Components V2
├── commands/
│   ├── definitions.ts         # Définitions des commandes /freebox et /mcports
│   └── register.ts            # Enregistrement instantané des commandes slash
├── handlers/
│   └── interactions.ts        # Routeur commandes, boutons, menus, autocomplétion & sécurité
├── web/
│   └── server.ts              # Dashboard Web sombre + API compatible + /health
└── scripts/
    └── pair.ts                # Assistant CLI d'appairage Freebox (`npm run pair`)
```

---

## 🔐 Sécurité & Bonnes pratiques
- **Ne commitez jamais** votre fichier `.env` ni vos tokens Discord / Freebox / MinePanel.
- Le fichier `.gitignore` exclut automatiquement `.env` et `data/*.sqlite*`.
- Utilisez `ALLOWED_GUILD_IDS` pour verrouiller votre bot sur votre serveur Discord personnel.

---

## 📄 Licence
Distribué sous licence **MIT** — voir [LICENSE](LICENSE).
