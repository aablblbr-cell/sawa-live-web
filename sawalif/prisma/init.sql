ALTER TABLE "Wallet" DROP CONSTRAINT IF EXISTS wallet_positive;
ALTER TABLE "Wallet" ADD CONSTRAINT wallet_positive CHECK (coins >= 0 AND diamonds >= 0);
CREATE OR REPLACE FUNCTION deny_change() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'ledger is append-only'; END $$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER ledger_lock BEFORE UPDATE OR DELETE ON "WalletTransaction" FOR EACH ROW EXECUTE FUNCTION deny_change();
INSERT INTO "Gift" (id,name,price) VALUES ('rose','وردة',1),('heart','قلب',10),('crown','تاج',500),('car','سيارة',2000),('plane','طائرة',5000),('legend','الأسطورة',20000) ON CONFLICT DO NOTHING;
