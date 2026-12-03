using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Chat.Authentication.Tests.Infrastructure;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.IdentityModel.Tokens;
using Microsoft.Data.SqlClient;
using Xunit;

namespace Chat.Authentication.Tests;

public sealed class RemainingAuthenticationIntegrationTests : IClassFixture<AuthWebApplicationFactory>
{
    private readonly AuthWebApplicationFactory _factory;
    public RemainingAuthenticationIntegrationTests(AuthWebApplicationFactory factory) => _factory = factory;

    [Fact]
    public async Task AUTH01_valid_otp_login_persists_session_and_rejects_otp_replay()
    {
        var mobile = AuthTestHelper.TestMobile("101");
        using var client = NewClient();
        await Initialize(client);
        var registration = await Verify(client, mobile);
        var profile = await client.PostAsJsonAsync("/api/auth/complete-profile", new { registrationToken = registration.RegistrationToken, userName = "Valid OTP User" });
        var login = await profile.Content.ReadFromJsonAsync<LoginPayload>();
        Assert.NotNull(login);
        Assert.False(string.IsNullOrWhiteSpace(login!.Token));
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login.Token);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/auth/session")).StatusCode);
        Assert.True(login.ExpiresAt > DateTime.UtcNow);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync("/api/auth/complete-profile", new { registrationToken = registration.RegistrationToken, userName = "Replay" })).StatusCode);
    }

    [Fact]
    public async Task AUTH03_expired_otp_is_rejected()
    {
        var mobile = AuthTestHelper.TestMobile("103");
        using var client = NewClient();
        await Initialize(client);
        await Send(client, mobile);
        Assert.True(_factory.Sms.TryGetCode(mobile, out var otp));
        await using var db = new SqlConnection(TestConnection);
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = "UPDATE dbo.OtpVerifications SET ExpiresAt = DATEADD(minute, -10, SYSUTCDATETIME()) WHERE Id = (SELECT TOP 1 Id FROM dbo.OtpVerifications WHERE IsUsed = 0 ORDER BY Id DESC);";
        Assert.Equal(1, await command.ExecuteNonQueryAsync());
        var response = await client.PostAsJsonAsync("/api/auth/verify-otp", new { mobileNumber = mobile, otp });
        Assert.NotEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/session")).StatusCode);
    }

    [Fact]
    public async Task AUTH05_request_rate_limit_returns_expected_rejection_without_server_error()
    {
        var mobile = AuthTestHelper.TestMobile("105");
        using var client = NewClient();
        await Initialize(client);
        await using var db = new SqlConnection(TestConnection);
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = "UPDATE dbo.OtpVerifications SET CreatedAt = DATEADD(second, -120, SYSUTCDATETIME()) WHERE Id = (SELECT MAX(Id) FROM dbo.OtpVerifications);";
        for (var request = 0; request < 30; request++)
        {
            var response = await client.PostAsJsonAsync("/api/auth/send-otp", new { mobileNumber = mobile });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            await command.ExecuteNonQueryAsync();
        }
        var rejected = await client.PostAsJsonAsync("/api/auth/send-otp", new { mobileNumber = mobile });
        Assert.Equal((HttpStatusCode)429, rejected.StatusCode);
    }

    [Fact]
    public async Task AUTH09_same_browser_rejects_second_account_until_logout()
    {
        using var clientA = NewClient();
        var first = await Register(clientA, AuthTestHelper.TestMobile("109"), "Browser A");
        clientA.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", first.Token);
        var blocked = await clientA.PostAsJsonAsync("/api/auth/send-otp", new { mobileNumber = AuthTestHelper.TestMobile("110") });
        Assert.Equal((HttpStatusCode)423, blocked.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await clientA.PostAsJsonAsync("/api/auth/logout", new { })).StatusCode);
    }

    [Fact]
    public async Task AUTH10_invalid_and_expired_jwts_are_rejected()
    {
        var mobile = AuthTestHelper.TestMobile("110");
        using var client = NewClient();
        var login = await Register(client, mobile, "JWT User");
        var expired = CreateToken(login.UserId, Guid.NewGuid(), DateTime.UtcNow.AddMinutes(-5), "Sandesh.Auth.Tests", "Sandesh.Auth.Tests.Client", "test-only-jwt-key-0123456789abcdef-0123456789abcdef");
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", expired);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/session")).StatusCode);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login.Token + "tampered");
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/session")).StatusCode);
    }

    [Fact]
    public async Task AUTH11_logout_revokes_previous_jwt()
    {
        using var client = NewClient();
        var login = await Register(client, AuthTestHelper.TestMobile("111"), "Logout User");
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login.Token);
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsJsonAsync("/api/auth/logout", new { })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/session")).StatusCode);
    }

    [Fact]
    public async Task AUTH08_takeover_requires_confirmation_then_revokes_old_session()
    {
        var mobile = AuthTestHelper.TestMobile("108");
        using var first = NewClient();
        var firstLogin = await Register(first, mobile, "Takeover User");
        first.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", firstLogin.Token);
        using var second = NewClient();
        await Initialize(second);
        await Send(second, mobile);
        Assert.True(_factory.Sms.TryGetCode(mobile, out var otp));
        var conflict = await second.PostAsJsonAsync("/api/auth/verify-otp", new { mobileNumber = mobile, otp });
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        var challenge = await conflict.Content.ReadFromJsonAsync<ConflictPayload>();
        Assert.NotNull(challenge?.ConfirmationToken);
        Assert.Equal(HttpStatusCode.OK, (await first.GetAsync("/api/auth/session")).StatusCode);
        var confirmed = await second.PostAsJsonAsync("/api/auth/verify-otp", new { mobileNumber = mobile, otp, confirmExistingSession = true, confirmationToken = challenge!.ConfirmationToken });
        Assert.Equal(HttpStatusCode.OK, confirmed.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await first.GetAsync("/api/auth/session")).StatusCode);
    }

    private const string TestConnection = "Server=localhost;Database=Sandesh_Auth_Test;Integrated Security=True;TrustServerCertificate=True;MultipleActiveResultSets=True";
    private HttpClient NewClient() => _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
    private static async Task Initialize(HttpClient client) => Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync("/api/auth/browser", null)).StatusCode);
    private async Task Send(HttpClient client, string mobile) => Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/auth/send-otp", new { mobileNumber = mobile })).StatusCode);
    private async Task<VerifyPayload> Verify(HttpClient client, string mobile)
    {
        await Send(client, mobile); Assert.True(_factory.Sms.TryGetCode(mobile, out var otp));
        var response = await client.PostAsJsonAsync("/api/auth/verify-otp", new { mobileNumber = mobile, otp });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode); return (await response.Content.ReadFromJsonAsync<VerifyPayload>())!;
    }
    private async Task<LoginPayload> Register(HttpClient client, string mobile, string name)
    {
        await Initialize(client); var verified = await Verify(client, mobile);
        var profile = await client.PostAsJsonAsync("/api/auth/complete-profile", new { registrationToken = verified.RegistrationToken, userName = name });
        Assert.Equal(HttpStatusCode.OK, profile.StatusCode); return (await profile.Content.ReadFromJsonAsync<LoginPayload>())!;
    }
    private static string CreateToken(string userId, Guid session, DateTime expires, string issuer, string audience, string key)
    {
        var creds = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(key)), SecurityAlgorithms.HmacSha256);
        return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(issuer, audience, [new Claim(ClaimTypes.NameIdentifier, userId), new Claim("sid", session.ToString())], expires: expires, signingCredentials: creds));
    }
    private sealed record VerifyPayload(string Status, string? RegistrationToken, LoginPayload? Login);
    private sealed record LoginPayload(string Token, string UserId, string UserName, DateTime ExpiresAt);
    private sealed record ConflictPayload(bool RequiresConfirmation, string Message, string ConfirmationToken);
}
