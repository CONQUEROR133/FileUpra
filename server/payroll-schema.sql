CREATE TABLE payroll_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  region TEXT NOT NULL,
  staff_count INTEGER NOT NULL CHECK (staff_count > 0),
  shift_forecast_key TEXT
) STRICT;
INSERT INTO payroll_config VALUES (1, 'СПБ, Мурманск, Сургут, Нижневартовск', 5, NULL);

CREATE TABLE payroll_grade (
  role TEXT NOT NULL CHECK (role IN ('manager','seller')),
  minimum INTEGER NOT NULL CHECK (minimum >= 0),
  amount REAL NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (role, minimum)
) STRICT;
INSERT INTO payroll_grade VALUES
  ('manager',0,0), ('manager',5000000,50000), ('manager',7500000,55000),
  ('manager',10000000,60000), ('manager',12500000,70000), ('manager',15000000,80000),
  ('manager',17500000,90000), ('manager',20000000,100000), ('manager',25000000,110000),
  ('manager',30000000,120000), ('manager',35000000,130000),
  ('seller',1000000,30000), ('seller',1500000,40000), ('seller',2000000,50000),
  ('seller',2500000,60000), ('seller',3000000,70000), ('seller',3500000,80000),
  ('seller',4000000,90000), ('seller',4500000,100000), ('seller',5000000,110000),
  ('seller',5500000,120000);

CREATE TABLE payroll_band (
  role TEXT NOT NULL CHECK (role IN ('manager','seller')),
  start_percent INTEGER NOT NULL CHECK (start_percent >= 0),
  rate REAL NOT NULL CHECK (rate >= 0),
  PRIMARY KEY (role, start_percent)
) STRICT;
INSERT INTO payroll_band VALUES
  ('manager',0,0), ('manager',80,0.03), ('manager',90,0.07), ('manager',100,0.01),
  ('seller',0,0.00625), ('seller',80,0.02), ('seller',90,0.03), ('seller',100,0.01),
  ('seller',500,0);
