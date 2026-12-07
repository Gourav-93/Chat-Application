using System.Net;
using System.Net.Http.Json;
using Chat.Authentication.Tests.Infrastructure;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Chat.Authentication.Tests;

public sealed class AuthHostSmokeTests : IClassFixture<AuthWebApplicationFactory>
{
    private readonly AuthWebApplicationFactory _factory;

    public AuthHostSmokeTests(AuthWebApplicationFactory factory) => _factory = factory;

    [Fact]
    public async Task Host_rejects_unauthenticated_session_check()
    {
        using var client = _factory.CreateClient();
        var response = await client.GetAsync("/api/auth/session");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Host_initializes_browser_and_captures_otp_without_sms_delivery()
    {
        using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        var browser = await client.PostAsync("/api/auth/browser", null);
        Assert.Equal(HttpStatusCode.NoContent, browser.StatusCode);

        var mobile = AuthTestHelper.TestMobile("202");
        var otpResponse = await client.PostAsJsonAsync("/api/auth/send-otp", new { mobileNumber = mobile });
        Assert.Equal(HttpStatusCode.OK, otpResponse.StatusCode);
        Assert.True(_factory.Sms.TryGetCode(mobile, out var code));
        Assert.DoesNotContain(code, otpResponse.Headers.ToString(), StringComparison.Ordinal);
    }
}
