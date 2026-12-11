import { ChannelType, SlashCommandBuilder } from "discord.js";

export function buildSlashCommands() {
  const freeboxCmd = new SlashCommandBuilder()
    .setName("freebox")
    .setDescription("Gestion complète, monitoring HD, mises à jour et stats de votre Freebox")
    .addSubcommand((sub) =>
      sub
        .setName("status")
        .setDescription("Tableau de bord complet en temps réel de la Freebox"),
    )
    .addSubcommand((sub) =>
      sub
        .setName("config")
        .setDescription("Inspecter toute la configuration de la Freebox (Système, Fibre, Wi-Fi, DHCP, Ports, VMs…)")
        .addStringOption((opt) =>
          opt
            .setName("section")
            .setDescription("Section à afficher")
            .addChoices(
              { name: "📋 Synthèse complète", value: "all" },
              { name: "🖥️ Système & Capteurs", value: "system" },
              { name: "🌐 WAN, Fibre & Switch", value: "network" },
              { name: "📶 Wi-Fi & Radios", value: "wifi" },
              { name: "🏷️ DHCP & Baux statiques", value: "dhcp" },
              { name: "🔀 Ports NAT & DMZ", value: "ports" },
              { name: "💾 Stockage & VMs", value: "storage" },
              { name: "🔐 VPN & Téléchargements", value: "vpn" },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("devices")
        .setDescription("Lister les appareils connectés sur le réseau local + conso du jour")
        .addStringOption((opt) =>
          opt
            .setName("filtre")
            .setDescription("Filtrer les appareils")
            .addChoices(
              { name: "🟢 Actifs uniquement", value: "active" },
              { name: "📶 Wi-Fi actifs", value: "wifi" },
              { name: "🔌 Ethernet actifs", value: "ethernet" },
              { name: "📋 Tous les appareils connus", value: "all" },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("graph")
        .setDescription("Générer un graphique HD 1440px (débit, températures, trafic ou topologie)")
        .addStringOption((opt) =>
          opt
            .setName("type")
            .setDescription("Type de graphique")
            .setRequired(true)
            .addChoices(
              { name: "📈 Débit Download / Upload (Mbps)", value: "debit" },
              { name: "🌡️ Températures & Ventilateur", value: "temp" },
              { name: "📊 Volume & Top Consommateurs", value: "trafic" },
              { name: "🗺️ Topologie Réseau LAN / Wi-Fi / Switch", value: "reseau" },
            ),
        )
        .addStringOption((opt) =>
          opt
            .setName("periode")
            .setDescription("Période analysée")
            .addChoices(
              { name: "1 heure", value: "1h" },
              { name: "6 heures", value: "6h" },
              { name: "24 heures / Aujourd'hui", value: "24h" },
              { name: "7 jours", value: "7j" },
              { name: "30 jours", value: "30j" },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("rapport")
        .setDescription("Générer le résumé quotidien complet du trafic réseau avec infographie HD")
        .addStringOption((opt) =>
          opt
            .setName("date")
            .setDescription("Date au format YYYY-MM-DD (ou 'hier', par défaut aujourd'hui)"),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("update")
        .setDescription("Vérifier les mises à jour Freebox OS et gérer la mise à jour auto en fenêtre calme")
        .addStringOption((opt) =>
          opt
            .setName("action")
            .setDescription("Action firmware")
            .addChoices(
              { name: "🔍 Vérifier maintenant", value: "check" },
              { name: "📊 Voir statut & historique", value: "status" },
              { name: "🌙 Activer/Désactiver la MÀJ auto calme", value: "toggle_auto" },
              { name: "🔄 Redémarrer pour mettre à jour (Admin)", value: "reboot" },
              { name: "🛑 Annuler un redémarrage planifié", value: "cancel" },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("ports")
        .setDescription("Gérer toutes les redirections de ports NAT de la Freebox (Admin)")
        .addStringOption((opt) =>
          opt
            .setName("action")
            .setDescription("Action sur les règles NAT")
            .setRequired(true)
            .addChoices(
              { name: "📋 Lister toutes les règles", value: "list" },
              { name: "🟢 Activer une règle (par ID)", value: "enable" },
              { name: "🔒 Désactiver une règle (par ID)", value: "disable" },
              { name: "➕ Créer une redirection", value: "add" },
              { name: "🗑️ Supprimer une règle (par ID)", value: "delete" },
            ),
        )
        .addIntegerOption((opt) =>
          opt.setName("rule_id").setDescription("ID de la règle Freebox (pour activer/désactiver/supprimer)"),
        )
        .addIntegerOption((opt) =>
          opt.setName("wan_port").setDescription("Port externe WAN (1–65535, pour créer)").setMinValue(1).setMaxValue(65535),
        )
        .addStringOption((opt) =>
          opt.setName("lan_ip").setDescription("IP LAN cible (ex: 192.168.1.94, pour créer)"),
        )
        .addIntegerOption((opt) =>
          opt.setName("lan_port").setDescription("Port interne LAN (défaut = wan_port)").setMinValue(1).setMaxValue(65535),
        )
        .addStringOption((opt) =>
          opt
            .setName("proto")
            .setDescription("Protocole (défaut: TCP)")
            .addChoices({ name: "TCP", value: "tcp" }, { name: "UDP", value: "udp" }),
        )
        .addStringOption((opt) =>
          opt.setName("comment").setDescription("Libellé / commentaire de la règle"),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("admin")
        .setDescription("Actions d'administration Freebox (Wi-Fi, Reboot, VM, Wake-on-LAN)")
        .addStringOption((opt) =>
          opt
            .setName("action")
            .setDescription("Action admin")
            .setRequired(true)
            .addChoices(
              { name: "📶 Activer le Wi-Fi", value: "wifi_on" },
              { name: "📵 Désactiver le Wi-Fi", value: "wifi_off" },
              { name: "⚡ Wake-on-LAN (réveiller un PC)", value: "wol" },
              { name: "▶️ Démarrer une VM Freebox", value: "vm_start" },
              { name: "⏹️ Arrêter une VM Freebox", value: "vm_stop" },
              { name: "🔄 Redémarrer la Freebox", value: "reboot" },
            ),
        )
        .addStringOption((opt) =>
          opt
            .setName("cible")
            .setDescription("Adresse MAC (pour WoL) ou ID de la VM (pour VM start/stop)")
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("panel")
        .setDescription("Déployer un panneau Components V2 persistant auto-actualisé dans ce salon (Admin)")
        .addStringOption((opt) =>
          opt
            .setName("type")
            .setDescription("Type de panneau live")
            .setRequired(true)
            .addChoices(
              { name: "📡 Vue générale Freebox", value: "overview" },
              { name: "🧱 Ports Minecraft ↔ Freebox", value: "mc-ports" },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("setup")
        .setDescription("Configurer les salons d'alertes, horaires firmware, rapport quotidien et auto-update (Admin)")
        .addChannelOption((opt) =>
          opt
            .setName("salon_alertes")
            .setDescription("Salon pour les alertes firmware & système")
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addChannelOption((opt) =>
          opt
            .setName("salon_rapport")
            .setDescription("Salon pour le rapport quotidien du trafic")
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addChannelOption((opt) =>
          opt
            .setName("salon_mcports")
            .setDescription("Salon pour les événements d'ouverture/fermeture des ports Minecraft")
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addStringOption((opt) =>
          opt.setName("heure_rapport").setDescription("Heure du rapport quotidien HH:MM (ex: 23:55)"),
        )
        .addStringOption((opt) =>
          opt.setName("heure_fw_matin").setDescription("Vérif. firmware du matin HH:MM (ex: 08:30)"),
        )
        .addStringOption((opt) =>
          opt.setName("heure_fw_soir").setDescription("Vérif. firmware du soir HH:MM (ex: 20:30)"),
        )
        .addStringOption((opt) =>
          opt.setName("fenetre_calme").setDescription("Plage calme auto-update HH:MM-HH:MM (ex: 02:00-06:30)"),
        )
        .addIntegerOption((opt) =>
          opt
            .setName("seuil_trafic_kos")
            .setDescription("Trafic max (Ko/s) considéré calme pour auto-update (défaut: 512)")
            .setMinValue(10)
            .setMaxValue(100000),
        )
        .addIntegerOption((opt) =>
          opt
            .setName("seuil_appareils")
            .setDescription("Max appareils actifs pour auto-update (0 = seuil auto P25 historique)")
            .setMinValue(0)
            .setMaxValue(200),
        )
        .addIntegerOption((opt) =>
          opt
            .setName("mc_idle_minutes")
            .setDescription("Délai auto-stop serveur Minecraft vide en minutes (0 = désactivé)")
            .setMinValue(0)
            .setMaxValue(180),
        ),
    );

  const mcPortsCmd = new SlashCommandBuilder()
    .setName("mcports")
    .setDescription("Gestion avancée des ports automatiques Minecraft (MinePanel ↔ Freebox)")
    .addSubcommand((sub) =>
      sub.setName("status").setDescription("Voir l'état en temps réel des serveurs Minecraft et ports Freebox"),
    )
    .addSubcommand((sub) =>
      sub.setName("sync").setDescription("Forcer immédiatement une synchronisation MinePanel ↔ Freebox"),
    )
    .addSubcommand((sub) =>
      sub
        .setName("toggle")
        .setDescription("Ouvrir ou fermer manuellement un port Minecraft (Admin)")
        .addIntegerOption((opt) =>
          opt.setName("port").setDescription("Numéro de port WAN").setRequired(true).setMinValue(1).setMaxValue(65535),
        )
        .addStringOption((opt) =>
          opt
            .setName("etat")
            .setDescription("Ouvrir ou fermer")
            .setRequired(true)
            .addChoices({ name: "🔓 Ouvrir", value: "open" }, { name: "🔒 Fermer", value: "close" }),
        )
        .addStringOption((opt) =>
          opt
            .setName("proto")
            .setDescription("Protocole (défaut: TCP)")
            .addChoices({ name: "TCP", value: "tcp" }, { name: "UDP", value: "udp" }),
        )
        .addIntegerOption((opt) =>
          opt
            .setName("verrou_minutes")
            .setDescription("Verrouiller cet état N minutes pour empêcher l'auto-sync de l'inverser")
            .setMinValue(1)
            .setMaxValue(1440),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("extra")
        .setDescription("Lier un port supplémentaire (VoiceChat UDP, Geyser, Dynmap…) à un serveur Minecraft (Admin)")
        .addStringOption((opt) =>
          opt
            .setName("action")
            .setDescription("Action")
            .setRequired(true)
            .addChoices(
              { name: "📋 Lister", value: "list" },
              { name: "➕ Ajouter", value: "add" },
              { name: "🗑️ Retirer", value: "remove" },
            ),
        )
        .addStringOption((opt) =>
          opt.setName("serveur").setDescription("Serveur MinePanel").setAutocomplete(true),
        )
        .addIntegerOption((opt) =>
          opt.setName("port").setDescription("Numéro de port (ex: 24454)").setMinValue(1).setMaxValue(65535),
        )
        .addStringOption((opt) =>
          opt
            .setName("proto")
            .setDescription("Protocole")
            .addChoices({ name: "UDP", value: "udp" }, { name: "TCP", value: "tcp" }),
        )
        .addStringOption((opt) =>
          opt.setName("label").setDescription("Libellé (ex: SimpleVoiceChat, Geyser, BlueMap)"),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("lock")
        .setDescription("Protéger un serveur contre l'auto-stop ou libérer son verrou (Admin)")
        .addStringOption((opt) =>
          opt.setName("serveur").setDescription("Serveur MinePanel").setRequired(true).setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt
            .setName("mode")
            .setDescription("Action de verrouillage")
            .setRequired(true)
            .addChoices(
              { name: "🛡️ Bloquer l'auto-stop (maintenir allumé)", value: "protect" },
              { name: "🔓 Réactiver le mode automatique normal", value: "unlock" },
            ),
        )
        .addIntegerOption((opt) =>
          opt
            .setName("duree_minutes")
            .setDescription("Durée du verrou en minutes (vide = permanent)")
            .setMinValue(5)
            .setMaxValue(10080),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName("history").setDescription("Afficher l'historique récent des ouvertures/fermetures de ports"),
    );

  return [freeboxCmd, mcPortsCmd];
}
