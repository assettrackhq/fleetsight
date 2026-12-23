-- A version of how each person signs in that only moves forward. A trigger raises it, so no path that
-- writes the address, the password or the authenticator can forget to. A restore from the trash
-- inserts the row as it was: raising it there keeps what was decided before the removal stale, and
-- fills it in for a person removed before this column existed.
ALTER TABLE "user" ADD COLUMN "sign_in_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE FUNCTION app.sign_in_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.sign_in_version := coalesce(NEW.sign_in_version, 0) + 1;
  ELSIF (NEW.email, NEW.password_hash, NEW.totp_secret)
    IS DISTINCT FROM (OLD.email, OLD.password_hash, OLD.totp_secret) THEN
    NEW.sign_in_version := OLD.sign_in_version + 1;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER sign_in_version BEFORE INSERT OR UPDATE ON "user" FOR EACH ROW EXECUTE FUNCTION app.sign_in_version();
