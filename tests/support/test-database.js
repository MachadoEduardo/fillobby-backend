import mongoose from "mongoose";

// "mongodb" é o serviço do compose.yaml, alcançável só pela rede interna do Docker.
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "mongodb"]);

function parseUri(uri) {
  try {
    // O parser do próprio driver, sem conectar: a regra vale para o mesmo destino que os testes usarão.
    return new mongoose.mongo.MongoClient(uri).options;
  } catch {
    // O erro original pode conter a URI com a senha, por isso não é repassado.
    throw new Error("Testes recusados: TEST_MONGO_URI é inválida.");
  }
}

export function assertTestDatabase(uri) {
  const { hosts, srvHost, dbName } = parseUri(uri);

  if (srvHost || !hosts.every(({ host }) => LOCAL_HOSTS.has(host))) {
    throw new Error(
      "Testes recusados: eles apagam coleções inteiras, e o endereço precisa ser local em TEST_MONGO_URI. Veja o README.",
    );
  }
  if (!dbName.endsWith("_test")) {
    throw new Error(
      "Testes recusados: eles apagam coleções inteiras, e o nome do banco precisa terminar em _test em TEST_MONGO_URI. Veja o README.",
    );
  }
}
