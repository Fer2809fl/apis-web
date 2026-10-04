declare module "mammoth" {
  interface ExtractRawTextInput {
    buffer?: Buffer;
    path?: string;
  }

  interface ExtractRawTextResult {
    value: string;
    messages: unknown[];
  }

  export function extractRawText(input: ExtractRawTextInput): Promise<ExtractRawTextResult>;
}

declare module "sql.js" {
  interface QueryExecResult {
    columns: string[];
    values: any[][];
  }
  
  interface Database {
    run(sql: string, params?: any[]): Database;
    exec(sql: string, params?: any[]): QueryExecResult[];
    export(): Uint8Array;
    close(): void;
  }
  
  interface SqlJsStatic {
    Database: {
      new (data?: Uint8Array): Database;
      (data?: Uint8Array): Database;
    };
  }
  
  interface SqlJsConfig {
    locateFile?: (file: string) => string;
  }
  
  export function initSqlJs(config?: SqlJsConfig): Promise<SqlJsStatic>;
  export { Database, SqlJsStatic };
  
  const init: typeof initSqlJs;
  export default init;
}

declare module "qrcode" {
  interface QRCodeToDataURLOptions {
    type?: "image/png" | "image/webp";
    width?: number;
    margin?: number;
    color?: {
      dark?: string;
      light?: string;
    };
  }
  
  export function toDataURL(
    text: string,
    options?: QRCodeToDataURLOptions,
    cb?: (error: Error | null, url: string) => void
  ): Promise<string>;
  
  export function toBuffer(
    text: string,
    options?: QRCodeToDataURLOptions,
    cb?: (error: Error | null, buffer: Buffer) => void
  ): Promise<Buffer>;
}

declare module "passport-google-oauth20" {
  import { Strategy as PassportStrategy } from "passport";
  
  interface Profile {
    id: string;
    displayName?: string;
    name?: { familyName?: string; givenName?: string };
    emails?: Array<{ value: string; verified?: boolean }>;
    photos?: Array<{ value: string }>;
    provider?: string;
  }
  
  interface StrategyOption {
    clientID: string;
    clientSecret: string;
    callbackURL: string;
    scope?: string[];
    userProfileURL?: string;
  }
  
  type VerifyFunction = (
    accessToken: string,
    refreshToken: string,
    profile: Profile,
    done: (error: any, user?: any) => void
  ) => void;
  
  export class Strategy extends PassportStrategy {
    constructor(options: StrategyOption, verify: VerifyFunction);
  }
}

declare module "passport-github2" {
  import { Strategy as PassportStrategy } from "passport";
  
  interface Profile {
    id: string;
    displayName?: string;
    username?: string;
    emails?: Array<{ value: string }>;
    photos?: Array<{ value: string }>;
    provider?: string;
  }
  
  interface StrategyOption {
    clientID: string;
    clientSecret: string;
    callbackURL: string;
    scope?: string[];
  }
  
  type VerifyFunction = (
    accessToken: string,
    refreshToken: string,
    profile: Profile,
    done: (error: any, user?: any) => void
  ) => void;
  
  export class Strategy extends PassportStrategy {
    constructor(options: StrategyOption, verify: VerifyFunction);
  }
}
declare module "baileysx";
declare module "nodemailer";
