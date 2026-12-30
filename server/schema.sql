-- Профили обслуживания. Начальный перечень можно дополнять из интерфейса.
CREATE TABLE profiles (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL CHECK (length(trim(name)) > 0),
  name_key TEXT NOT NULL UNIQUE
) STRICT;

-- Менеджеры. Каждый ведёт клиентов одного профиля.
CREATE TABLE managers (
  id            TEXT PRIMARY KEY,
  full_name     TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  profile_id    TEXT NOT NULL REFERENCES profiles (id) ON DELETE RESTRICT,
  full_name_key TEXT NOT NULL
) STRICT;

CREATE INDEX managers_by_profile ON managers (profile_id);

-- Клиенты-юрлица. profile_id: какое обслуживание требуется клиенту.
-- Одно юрлицо по одному профилю обслуживается только один раз.
CREATE TABLE clients (
  id         TEXT PRIMARY KEY,
  manager_id TEXT NOT NULL REFERENCES managers (id) ON DELETE RESTRICT,
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE RESTRICT,
  name_key   TEXT NOT NULL,
  UNIQUE (name_key, profile_id)
) STRICT;

CREATE INDEX clients_by_manager ON clients (manager_id);

-- ID не меняются даже при прямом UPDATE.
CREATE TRIGGER managers_id_is_immutable BEFORE UPDATE OF id ON managers
WHEN NEW.id <> OLD.id BEGIN SELECT RAISE(ABORT, 'ID менеджера менять нельзя'); END;

CREATE TRIGGER clients_id_is_immutable BEFORE UPDATE OF id ON clients
WHEN NEW.id <> OLD.id BEGIN SELECT RAISE(ABORT, 'ID клиента менять нельзя'); END;
