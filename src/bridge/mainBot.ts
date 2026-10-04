import { config } from "../config.js";

/**
 * Datos del bot principal (nombre / logo / prefijo) que la web necesita de forma
 * SÍNCRONA en cada request. El bot los envía al conectarse y cada vez que cambian;
 * mientras tanto se usan valores por defecto.
 */
export interface MainBotInfo { name: string; logo: string; prefix: string; }

let info: MainBotInfo = {
  name: config.botName,
  logo: config.globalLogo,
  prefix: ".",
};

export function setMainBotInfo(patch: Partial<MainBotInfo>): void {
  info = { ...info, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined && v !== "")) } as MainBotInfo;
}
export const getMainBotName = (): string => info.name;
export const getMainBotLogo = (): string => info.logo;
export const getMainBotPrefix = (): string => info.prefix;
