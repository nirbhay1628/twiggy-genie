import { database, seed } from "../services/database.ts";
const db = database();
console.log(JSON.stringify(seed(db)));
db.close();
