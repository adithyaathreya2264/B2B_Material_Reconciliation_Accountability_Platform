import { unavailable } from "@/infrastructure/http/unavailable";
// Readiness stays closed until hosted OAuth and database gates are verified.
export function GET() { return unavailable(); }
