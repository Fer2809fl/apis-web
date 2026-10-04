import "express";
import "express-session";

declare module "express" {
  interface Request {
    session: any;
    user?: any;
    isAuthenticated(): boolean;
    login(user: any, done?: (err: any) => void): void;
    logout(done?: (err: any) => void): void;
  }
}

declare module "express-session" {
  interface SessionData {
    returnTo?: string;
    success?: string;
    error?: string;
  }
}
