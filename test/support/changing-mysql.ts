import { execFileSync } from 'node:child_process';

import type { DatabaseLoginInput } from '@shared/database.js';
import { startMysql, type MysqlSandbox } from './mysql-fixture.js';
import { DB_PASSWORD } from './shop-database.js';

export const mysqlLogin = (port: number): DatabaseLoginInput => ({
  id: null,
  allowsChanges: true,
  engine: 'mysql',
  hostname: '127.0.0.1',
  port,
  username: 'app',
  password: DB_PASSWORD,
  database: '',
});

/** A careless server, as many old ones are: it cuts what does not fit, unless it is told not to. */
const SETUP = `
  SET GLOBAL sql_mode = 'NO_ENGINE_SUBSTITUTION';
  CREATE USER app@'%' IDENTIFIED BY '${DB_PASSWORD}'; GRANT ALL ON *.* TO app@'%';
  CREATE DATABASE shop CHARACTER SET utf8mb4; USE shop;
  CREATE TABLE people (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(10), age TINYINT NOT NULL DEFAULT 18, note TEXT);
  CREATE TABLE kinds (
    id BIGINT UNSIGNED PRIMARY KEY, tiny TINYINT(1), price DECIMAL(30,10), f FLOAT, d DOUBLE, day DATE, t TIME(3),
    dt DATETIME(6), ts TIMESTAMP NULL, y YEAR, js JSON, e ENUM('a','b','c'), s SET('x','y','z'), c CHAR(5),
    txt LONGTEXT, latin VARCHAR(20) CHARACTER SET latin1, raw VARBINARY(100), bits BIT(3), g GEOMETRY,
    twice INT GENERATED ALWAYS AS (tiny * 2) STORED);
  CREATE TABLE codes (code VARCHAR(20) COLLATE utf8mb4_general_ci PRIMARY KEY, n INT);
  CREATE TABLE exact_codes (code VARCHAR(20) COLLATE utf8mb4_bin PRIMARY KEY, n INT);
  CREATE TABLE pairs (a DECIMAL(20,2), b DATETIME, n INT, PRIMARY KEY (a, b));
  CREATE TABLE byte_keys (id BINARY(16) PRIMARY KEY, n INT);
  CREATE TABLE float_keys (id FLOAT PRIMARY KEY, n INT);
  CREATE TABLE moments (at TIMESTAMP PRIMARY KEY, n INT);
  CREATE TABLE \`odd \`\` "na'me\` (\`k; --\` INT PRIMARY KEY, \`va\`\`l?ue\` VARCHAR(50));
  CREATE TABLE customers (id INT PRIMARY KEY);
  CREATE TABLE orders (id INT PRIMARY KEY, customer_id INT, FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE);
  CREATE TABLE lines_ (id INT PRIMARY KEY, order_id INT, FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE SET NULL);
  CREATE TABLE strict_lines (id INT PRIMARY KEY, order_id INT, FOREIGN KEY (order_id) REFERENCES orders (id));
  CREATE TABLE old_log (id INT PRIMARY KEY, what VARCHAR(50)) ENGINE = MyISAM;
  CREATE TABLE watched (id INT PRIMARY KEY, n INT);
  CREATE TRIGGER watch AFTER UPDATE ON watched FOR EACH ROW INSERT INTO old_log VALUES (NEW.n, 'changed');
  CREATE TABLE lowered (id INT PRIMARY KEY, mail VARCHAR(50));
  CREATE TRIGGER lower_mail BEFORE UPDATE ON lowered FOR EACH ROW SET NEW.mail = LOWER(NEW.mail);
  CREATE TABLE keyless (id INT, u INT NOT NULL UNIQUE);
  CREATE VIEW adults AS SELECT * FROM people WHERE age >= 18;
  CREATE VIEW log_view AS SELECT * FROM old_log;
  CREATE FUNCTION add_log(n INT) RETURNS INT DETERMINISTIC BEGIN INSERT INTO old_log VALUES (n, 'f'); RETURN n; END;
  CREATE DATABASE other; CREATE TABLE other.links (id INT PRIMARY KEY, customer_id INT,
    FOREIGN KEY (customer_id) REFERENCES shop.customers (id) ON DELETE CASCADE);
`;

/** A server in a place where the clocks are changed twice a year. */
export async function startMysqlToChange(port: number): Promise<MysqlSandbox> {
  const mysql = await startMysql(port);
  const zones = execFileSync('mysql_tzinfo_to_sql', ['/usr/share/zoneinfo/Europe/Bucharest', 'Europe/Bucharest']);
  await mysql.admin.query(`SET GLOBAL log_bin_trust_function_creators = 1; USE mysql; ${zones.toString()}
    SET GLOBAL time_zone = 'Europe/Bucharest'; SET time_zone = 'Europe/Bucharest'; ${SETUP}`);
  return mysql;
}
