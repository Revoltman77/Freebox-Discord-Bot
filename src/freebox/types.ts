export interface FreeboxApiVersion {
  uid: string;
  device_name: string;
  api_version: string;
  api_base_url: string;
  device_type: string;
  box_model: string;
  box_model_name: string;
  api_domain?: string;
  https_available?: boolean;
  https_port?: number;
}

export interface FreeboxSensor {
  id: string;
  name: string;
  value: number;
}

export interface FreeboxFan {
  id: string;
  name: string;
  value: number;
}

export interface FreeboxSystemConfig {
  firmware_version: string;
  mac: string;
  serial: string;
  uptime: string;
  uptime_val: number;
  board_name: string;
  disk_status?: string;
  user_main_storage?: string;
  box_authenticated?: boolean;
  sensors?: FreeboxSensor[];
  fans?: FreeboxFan[];
  temp_cpum?: number;
  temp_cpub?: number;
  temp_sw?: number;
  fan_rpm?: number;
  model_info?: {
    pretty_name?: string;
    name?: string;
    wifi_type?: string;
    has_vm?: boolean;
    has_lan_sfp?: boolean;
    has_eco_wifi?: boolean;
    customer_hdd_slots?: number;
  };
}

export interface FreeboxConnectionStatus {
  state: string;
  type: string;
  media: string;
  ipv4: string;
  ipv4_port_range?: [number, number];
  ipv6?: string;
  rate_down: number; // bytes/s
  rate_up: number; // bytes/s
  bandwidth_down: number; // bits/s
  bandwidth_up: number; // bits/s
  bytes_down: number;
  bytes_up: number;
}

export interface FreeboxConnectionConfig {
  ping?: boolean;
  is_secure_pass?: boolean;
  remote_access?: boolean;
  remote_access_port?: number;
  remote_access_ip?: string;
  api_remote_access?: boolean;
  api_domain?: string;
  https_available?: boolean;
  https_port?: number;
  wol?: boolean;
  adblock?: boolean;
  allow_token_request?: boolean;
  sip_alg?: boolean;
}

export interface FreeboxFtthStatus {
  link: boolean;
  link_type?: string;
  has_sfp?: boolean;
  sfp_present?: boolean;
  sfp_alim_ok?: boolean;
  sfp_has_power_report?: boolean;
  sfp_has_signal?: boolean;
  sfp_model?: string;
  sfp_vendor?: string;
  sfp_serial?: string;
  sfp_pwr_rx?: number; // 1/100 dBm
  sfp_pwr_tx?: number; // 1/100 dBm
}

export interface FreeboxIpv6Config {
  ipv6_enabled: boolean;
  ipv6_firewall?: boolean;
  ipv6_prefix_firewall?: boolean;
  ipv6ll?: string;
  delegations?: Array<{ prefix: string; next_hop: string }>;
}

export interface FreeboxLanHost {
  id: string;
  primary_name: string;
  default_name?: string;
  host_type?: string;
  vendor_name?: string;
  active: boolean;
  reachable: boolean;
  persistent?: boolean;
  first_activity?: number;
  last_activity?: number;
  last_time_reachable?: number;
  interface?: string;
  l2ident?: { id: string; type: string };
  l3connectivities?: Array<{
    addr: string;
    af: "ipv4" | "ipv6";
    active: boolean;
    reachable: boolean;
    last_activity?: number;
  }>;
  access_point?: {
    mac?: string;
    type?: string; // gateway | repeater
    connectivity_type?: string; // wifi | ethernet
    uid?: string;
    rx_bytes?: number;
    tx_bytes?: number;
    rx_rate?: number;
    tx_rate?: number;
    wifi_information?: {
      band?: string; // 2d4 | 5g | 6g
      ssid?: string;
      bssid?: string;
      standard?: string;
      signal?: number; // dBm
      sess_duration?: number;
      phy_rx_rate?: number;
      phy_tx_rate?: number;
    };
    ethernet_information?: {
      speed?: number;
      duplex?: string;
      max_port_speed?: number;
      link?: string;
    };
  };
  network_control?: {
    current_mode?: string;
    profile_id?: number;
    name?: string;
  };
}

export interface FreeboxSwitchPort {
  id: number;
  name: string;
  link: string; // up | down
  duplex?: string;
  mode?: string;
  speed?: string;
  rrd_id?: string;
  mac_list?: Array<{ mac: string; hostname: string }>;
}

export interface FreeboxSwitchPortStats {
  rx_good_bytes?: number;
  tx_bytes?: number;
  rx_bytes_rate?: number;
  tx_bytes_rate?: number;
  rx_good_packets?: number;
  tx_packets?: number;
  rx_err_packets?: number;
  rx_discard_packets?: number;
  tx_collisions?: number;
}

export interface FreeboxWifiConfig {
  enabled: boolean;
  power_saving?: boolean;
  mac_filter_state?: string;
  expected_phys?: number;
}

export interface FreeboxWifiAp {
  id: number;
  name: string;
  status?: {
    state?: string;
    channel_width?: number;
    primary_channel?: number;
    secondary_channel?: number;
    dfs_cac_remaining_time?: number;
  };
  config?: {
    band?: string;
    channel_width?: number;
    primary_channel?: number;
    ht?: { ht_enabled?: boolean; vht_enabled?: boolean; he_enabled?: boolean; eht_enabled?: boolean };
  };
}

export interface FreeboxWifiBss {
  id: string;
  phy_id: number;
  status?: { state?: string; sta_count?: number; authorized_sta_count?: number };
  config?: { enabled?: boolean; hide_ssid?: boolean; encryption?: string; ssid?: string };
  bss_params?: { enabled?: boolean; ssid?: string; encryption?: string };
  shared_bss_params?: { enabled?: boolean; ssid?: string; encryption?: string };
  use_shared_params?: boolean;
}

export interface FreeboxWifiStation {
  id?: string;
  mac?: string;
  hostname?: string;
  rx_bytes?: number;
  tx_bytes?: number;
  rx_rate?: number;
  tx_rate?: number;
  signal?: number;
  state?: string;
  bssid?: string;
  host?: FreeboxLanHost;
}

export interface FreeboxDhcpConfig {
  enabled: boolean;
  gateway?: string;
  netmask?: string;
  ip_range_start?: string;
  ip_range_end?: string;
  sticky_assign?: boolean;
  always_broadcast?: boolean;
  dns?: string[];
}

export interface FreeboxDhcpStaticLease {
  id: string;
  mac: string;
  ip: string;
  hostname?: string;
  comment?: string;
}

export interface FreeboxPortRedir {
  id: number;
  enabled: boolean;
  ip_proto: "tcp" | "udp";
  wan_port_start: number;
  wan_port_end: number;
  lan_ip: string;
  lan_port: number;
  src_ip?: string;
  hostname?: string;
  comment?: string;
  valid?: boolean;
}

export interface FreeboxDmzConfig {
  enabled: boolean;
  ip: string;
}

export interface FreeboxStorageDisk {
  id: number;
  model?: string;
  serial?: string;
  type?: string;
  state?: string;
  connector?: string;
  temp?: number;
  spinning?: boolean;
  idle?: boolean;
  total_bytes?: number;
  read_error_requests?: number;
  write_error_requests?: number;
  partitions?: Array<{
    id: number;
    label?: string;
    fstype?: string;
    state?: string;
    total_bytes?: number;
    used_bytes?: number;
    free_bytes?: number;
    path?: string;
  }>;
}

export interface FreeboxVm {
  id: number;
  name: string;
  status: string; // running | stopped | starting | stopping
  os?: string;
  vcpus: number;
  memory: number; // MB
  mac?: string;
  disk_path?: string;
  disk_type?: string;
}

export interface FreeboxVpnServer {
  name: string;
  type: string;
  state: string;
  connection_count?: number;
  auth_connection_count?: number;
}

export interface FreeboxVpnClientStatus {
  enabled?: boolean;
  state?: string;
  active_vpn?: string;
  ip?: string;
  rx_rate?: number;
  tx_rate?: number;
}

export interface FreeboxDownloadStats {
  nb_tasks?: number;
  nb_tasks_active?: number;
  nb_tasks_downloading?: number;
  nb_tasks_seeding?: number;
  nb_tasks_stopped?: number;
  nb_tasks_error?: number;
  rx_rate?: number;
  tx_rate?: number;
  throttling_mode?: string;
}

export interface FreeboxUpdateStatus {
  state?: string; // up_to_date | checking | available | downloading | ready | ...
  [key: string]: unknown;
}

export interface FreeboxRrdPoint {
  time: number;
  [field: string]: number;
}

export interface FreeboxRrdResult {
  date_start: number;
  date_end: number;
  data: FreeboxRrdPoint[];
}

export interface FreeboxFullSnapshot {
  fetchedAt: number;
  apiVersion: FreeboxApiVersion | null;
  system: FreeboxSystemConfig;
  connection: FreeboxConnectionStatus;
  connectionConfig: FreeboxConnectionConfig | null;
  ftth: FreeboxFtthStatus | null;
  ipv6: FreeboxIpv6Config | null;
  lanHosts: FreeboxLanHost[];
  switchPorts: Array<FreeboxSwitchPort & { stats?: FreeboxSwitchPortStats | null }>;
  wifiConfig: FreeboxWifiConfig | null;
  wifiAps: FreeboxWifiAp[];
  wifiBss: FreeboxWifiBss[];
  dhcpConfig: FreeboxDhcpConfig | null;
  staticLeases: FreeboxDhcpStaticLease[];
  portRedirs: FreeboxPortRedir[];
  dmz: FreeboxDmzConfig | null;
  disks: FreeboxStorageDisk[];
  vms: FreeboxVm[];
  vpnServers: FreeboxVpnServer[];
  vpnClient: FreeboxVpnClientStatus | null;
  downloadStats: FreeboxDownloadStats | null;
  updateStatus: FreeboxUpdateStatus | null;
}
