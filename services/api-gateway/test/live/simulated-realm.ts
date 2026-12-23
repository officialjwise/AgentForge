// Imported before the configuration is read: the gateway of this test trusts the test's own realm.
import { realm } from "./simulated";
process.env.OIDC_ISSUER = `http://localhost:${process.env.KC_PORT ?? "58080"}/realms/${realm}`;
process.env.AUTH_PROVIDERS = "password,google,github";
