# Test commands for agents
## Linting
Always use
```bash
npx npm run lint
```
## Testing
Always use
```bash
npx tsx <test-file>
```
## Database backed testing
For testing database connections, read and write and verify sql queries use docker to run postgres.
```bash
docker run --rm -d --name test-postgres -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres
```