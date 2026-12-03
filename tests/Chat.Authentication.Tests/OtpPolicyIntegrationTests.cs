using System.Net;
using System.Net.Http.Json;
using Chat.Authentication.Tests.Infrastructure;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Chat.Authentication.Tests;

public sealed class OtpPolicyIntegrationTests : IClassFixture<AuthWebApplicationFactory>
{
    private readonly AuthWebApplicationFactory _factory;

    public OtpPolicyIntegrationTests(AuthWebApplicationFactory factory) => _factory = factory;

    [Fact]
    public async Task AUTH02_incorrect_otp_is_rejected_and_does_not_create_a_session()
    {
        var mobile = AuthTestHelper.TestMobile("402");
        using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync("/api/auth/browser", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/auth/send-otp", new { mobileNumber = mobile })).StatusCode);
        Assert.True(_factory.Sms.TryGetCode(mobile, out var validOtp));
        var response = await client.PostAsJsonAsync("/api/auth/verify-otp", new { mobileNumber = mobile, otp = validOtp == "000000" ? "000001" : "000000" });
        Assert.NotEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/session")).StatusCode);
    }

    [Fact]
    public async Task AUTH04_resend_cooldown_rejects_immediate_second_request()
    {
        var mobile = AuthTestHelper.TestMobile("404");
        using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync("/api/auth/browser", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/auth/send-otp", new { mobileNumber = mobile })).StatusCode);
        var second = await client.PostAsJsonAsync("/api/auth/send-otp", new { mobileNumber = mobile });
        Assert.Equal((HttpStatusCode)429, second.StatusCode);
    }
}
