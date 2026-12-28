export const DB_PASSWORD = 'parola bazei ș';
export const ORDERS = 250;

/** An administrator, two small databases, and one with an unusual name. */
export const SETUP = `
  CREATE USER app@'%' IDENTIFIED BY '${DB_PASSWORD}'; GRANT ALL ON *.* TO app@'%';
  CREATE DATABASE shop; CREATE DATABASE \`odd.na\`\`me\`; USE shop;
  CREATE TABLE orders (id BIGINT PRIMARY KEY, name VARCHAR(50), total DECIMAL(30,2), made DATETIME, raw VARBINARY(100), note TEXT);
  INSERT INTO orders WITH RECURSIVE n AS (SELECT 1 i UNION ALL SELECT i + 1 FROM n WHERE i < ${ORDERS})
    SELECT i, CONCAT('Țară ', i), i + 0.5, '2026-12-26 10:00:00', UNHEX('00ff'), NULL FROM n;
  CREATE VIEW big AS SELECT * FROM orders WHERE total > 100;
  CREATE TABLE ids (id BIGINT UNSIGNED); INSERT INTO ids VALUES (18446744073709551615);
  CREATE TABLE ties (id INT PRIMARY KEY, kind INT, filler VARCHAR(200));
  INSERT INTO ties SELECT a.id * 2 + b.id, a.id % 3, REPEAT('x', 200) FROM orders a, orders b WHERE a.id <= 250 AND b.id <= 2;
  CREATE TABLE keyless AS SELECT id, kind, filler FROM ties;
  CREATE DATABASE map; USE map;
  CREATE TABLE counties (id INT PRIMARY KEY);
  CREATE TABLE cities (id INT PRIMARY KEY, county_id INT NOT NULL, FOREIGN KEY (county_id) REFERENCES counties (id));
  CREATE TABLE mayors (id INT PRIMARY KEY, city_id INT UNIQUE, FOREIGN KEY (city_id) REFERENCES cities (id));
  CREATE VIEW everything AS SELECT * FROM cities; USE shop;
  CREATE PROCEDURE wipe() DELETE FROM orders;
`;
