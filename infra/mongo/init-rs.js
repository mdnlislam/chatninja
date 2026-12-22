/*
 * Idempotently initiate the single-member replica set.
 *
 * The member host MUST be `localhost:27017`, not the compose service name: a
 * client performs topology discovery against the *advertised* member host, and
 * neither the developer's machine nor a CI runner can resolve `mongo`. With
 * `localhost:27017` advertised and port 27017 published, a host client connecting
 * to localhost:27017?replicaSet=rs0 discovers a member it can actually reach.
 *
 * A replica set is required, not optional: docs/04 § Invariants needs multi-document
 * transactions (signup writes user + account + membership + DEK atomically) and
 * docs/12 needs change streams.
 */
try {
  const status = rs.status();
  print(`rs0 already initiated, state: ${status.myState}`);
} catch (err) {
  print(`initiating rs0 (${err.codeName ?? err.message})`);
  rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'localhost:27017' }] });
}

// Block until this member is primary, so dependents can write immediately.
for (let i = 0; i < 60; i++) {
  if (db.hello().isWritablePrimary) {
    print('rs0 primary is writable');
    quit(0);
  }
  sleep(500);
}
print('timed out waiting for a writable primary');
quit(1);
