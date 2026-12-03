using Chat.Authentication.Tests.Infrastructure;
using Microsoft.Data.SqlClient;
using Xunit;

namespace Chat.Authentication.Tests;

public sealed class AuthenticationInfrastructureTests(TestDatabaseFixture database)
    : IClassFixture<TestDatabaseFixture>
{
    [Fact]
    public async Task Dedicated_database_is_reachable_and_isolated()
    {
        await using var connection = new SqlConnection(database.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT DB_NAME(), OBJECT_ID(N'dbo.Users'), OBJECT_ID(N'dbo.OtpVerifications');";
        await using var reader = await command.ExecuteReaderAsync();
        Assert.True(await reader.ReadAsync());
        Assert.Equal(TestDatabaseFixture.DatabaseName, reader.GetString(0));
        Assert.NotEqual(0, reader.IsDBNull(1) ? 0 : reader.GetInt32(1));
        Assert.NotEqual(0, reader.IsDBNull(2) ? 0 : reader.GetInt32(2));
    }

    [Fact]
    public async Task Fake_sms_sender_captures_codes_without_network_delivery()
    {
        var sender = new FakeSmsSender();
        var mobile = AuthTestHelper.TestMobile("101");
        await sender.SendOtpAsync(mobile, "000000");
        Assert.True(sender.TryGetCode(mobile, out var code));
        Assert.Equal("000000", code);
    }
}
