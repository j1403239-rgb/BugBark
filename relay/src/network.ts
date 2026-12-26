import { hostname, networkInterfaces } from "node:os";
import type { RelayPlace } from "../../src/sync/protocol";

/** ほかのPCからつながらない、仮想のネットワーク */
const VIRTUAL = /vethernet|virtual|vmware|vbox|docker|^br-|^veth|virbr|wsl|loopback|tailscale|zerotier|tun|tap|bridge|awdl|llw|vmnet|vmenet/i;

/** ほかのPCからつなぐときの場所。アドレスが変わったときのために、PCの名前も最後に加える */
export function findPlace(port: number): RelayPlace {
  const found = Object.entries(networkInterfaces()).flatMap(([name, list = []]) =>
    list
      .filter(({ family, internal, address }) => family === "IPv4" && !internal && !address.startsWith("169.254."))
      .map(({ address }) => ({ address, virtual: VIRTUAL.test(name) })),
  );
  found.sort((a, b) => Number(a.virtual) - Number(b.virtual));
  const name = hostname().replace(/\.local$/i, "");
  const local = /^[a-z0-9-]+$/i.test(name) ? [`${name.toLowerCase()}.local`] : [];
  return { addresses: [...found.map(({ address }) => address), ...local], port };
}
