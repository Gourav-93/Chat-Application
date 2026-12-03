using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Chat.Authentication.Tests.Infrastructure;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Chat.Authentication.Tests;

public sealed class OtpAuthenticationIntegrationTests : IClassFixture<AuthWebApplicationFactory>
{
    private readonly AuthWebApplicationFactory _factory;

    public OtpAuthenticationIntegrationTests(AuthWebApplicationFactory factory) => _factory = factory;

    [Fact]
    public async Task AUTH06_new_user_profile_completion_creates_one_authenticated_account()
    {
        var mobile = AuthTestHelper.TestMobile("306");
        using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        await InitializeBrowser(client);
        var token = await RequestAndVerifyAsRegistration(client, mobile);

        var profile = await client.PostAsJsonAsync("/api/auth/complete-profile", new { registrationToken = token, userName = "Auth Test User" });
        Assert.Equal(HttpStatusCode.OK, profile.StatusCode);
        var login = await profile.Content.ReadFromJsonAsync<LoginPayload>();
        Assert.NotNull(login);
        Assert.False(string.IsNullOrWhiteSpace(login!.Token));

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login.Token);
        var session = await client.GetAsync("/api/auth/session");
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);

        var replay = await client.PostAsJsonAsync("/api/auth/complete-profile", new { registrationToken = token, userName = "Replay" });
        Assert.Equal(HttpStatusCode.Conflict, replay.StatusCode);
    }

    [Fact]
    public async Task AUTH07_existing_user_login_returns_signed_in_without_duplicate_registration()
    {
        var mobile = AuthTestHelper.TestMobile("307");
        using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        await InitializeBrowser(client);
        var registrationToken = await RequestAndVerifyAsRegistration(client, mobile);
        var profile = await client.PostAsJsonAsync("/api/auth/complete-profile", new { registrationToken, userName = "Existing Auth User" });
        var firstLogin = await profile.Content.ReadFromJsonAsync<LoginPayload>();
        Assert.NotNull(firstLogin);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", firstLogin!.Token);
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsJsonAsync("/api/auth/logout", new { })).StatusCode);
        client.DefaultRequestHeaders.Authorization = null;

        await InitializeBrowser(client);
        var signedIn = await RequestAndVerify(client, mobile);
        Assert.Equal("signedIn", signedIn.Status);
        Assert.NotNull(signedIn.Login);
        Assert.Equal(firstLogin.UserId, signedIn.Login!.UserId);
    }

    private async Task<string> RequestAndVerifyAsRegistration(HttpClient client, string mobile)
    {
        var verified = await RequestAndVerify(client, mobile);
        Assert.Equal("profileRequired", verified.Status);
        Assert.False(string.IsNullOrWhiteSpace(verified.RegistrationToken));
        return verified.RegistrationToken!;
    }

    private async Task<VerifyPayload> RequestAndVerify(HttpClient client, string mobile)
    {
        var send = await client.PostAsJsonAsync("/api/auth/send-otp", new { mobileNumber = mobile });
        Assert.Equal(HttpStatusCode.OK, send.StatusCode);
        Assert.True(_factory.Sms.TryGetCode(mobile, out var otp));
        var verify = await client.PostAsJsonAsync("/api/auth/verify-otp", new { mobileNumber = mobile, otp });
        Assert.Equal(HttpStatusCode.OK, verify.StatusCode);
        return (await verify.Content.ReadFromJsonAsync<VerifyPayload>())!;
    }

    private static async Task InitializeBrowser(HttpClient client)
    {
        var response = await client.PostAsync("/api/auth/browser", null);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    private sealed record VerifyPayload(string Status, string? RegistrationToken, LoginPayload? Login);
    private sealed record LoginPayload(string Token, string UserId, string UserName, DateTime ExpiresAt);
}
