import dotenv from "dotenv";
import { assertTestDatabase } from "./test-database.js";

export default function setup() {
  // Os workers herdam este ambiente, então conectam exatamente no endereço conferido aqui.
  dotenv.config({ quiet: true });
  if (process.env.TEST_MONGO_URI) assertTestDatabase(process.env.TEST_MONGO_URI);
}
