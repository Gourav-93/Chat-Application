using Microsoft.Data.SqlClient;
using Xunit;

namespace Chat.Authentication.Tests.Infrastructure;

public sealed class TestDatabaseFixture : IAsyncLifetime
{
    public const string DatabaseName = "Sandesh_Auth_Test";
    public string ConnectionString { get; } =
        $"Server=127.0.0.1;Database={DatabaseName};Integrated Security=True;Encrypt=False;TrustServerCertificate=True;MultipleActiveResultSets=True";

    public async Task InitializeAsync()
    {
        var builder = new SqlConnectionStringBuilder(ConnectionString);
        if (!string.Equals(builder.InitialCatalog, DatabaseName, StringComparison.Ordinal))
            throw new InvalidOperationException("Authentication tests may only use Sandesh_Auth_Test.");

        await using var connection = new SqlConnection(ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT DB_NAME();";
        var actual = (string?)await command.ExecuteScalarAsync();
        if (!string.Equals(actual, DatabaseName, StringComparison.Ordinal))
            throw new InvalidOperationException("Authentication test database safety check failed.");
    }

    public Task DisposeAsync() => Task.CompletedTask;
}
