using Chat.Api.Controllers;
using Chat.Application.Interfaces;
using Chat.Application.Configuration;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Chat.Authentication.Tests.Infrastructure;

public sealed class AuthWebApplicationFactory : WebApplicationFactory<AuthController>
{
    public FakeSmsSender Sms { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, configuration) =>
        {
            var keyA = Convert.ToBase64String(Enumerable.Range(1, 32).Select(i => (byte)i).ToArray());
            var keyB = Convert.ToBase64String(Enumerable.Range(33, 32).Select(i => (byte)i).ToArray());
            configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] = "Server=localhost;Database=Sandesh_Auth_Test;Integrated Security=True;TrustServerCertificate=True;MultipleActiveResultSets=True",
                ["Jwt:Key"] = "test-only-jwt-key-0123456789abcdef-0123456789abcdef",
                ["Jwt:Issuer"] = "Sandesh.Auth.Tests",
                ["Jwt:Audience"] = "Sandesh.Auth.Tests.Client",
                ["Jwt:ExpiryInDays"] = "1",
                ["Otp:HashingKey"] = "test-only-otp-hashing-key-0123456789abcdef-0123456789abcdef",
                ["Otp:ExposeForLocalTesting"] = "false",
                ["DataProtection:CurrentEncryptionKeyVersion"] = "v1",
                ["DataProtection:EncryptionKeys:v1"] = keyA,
                ["DataProtection:LookupHashKey"] = keyB,
                ["DataProtection:LegacyColumnsPresent"] = "false",
                ["Privacy:CurrentPepperVersion"] = "v1",
                ["Privacy:PepperKeys:v1"] = "test-only-privacy-pepper-key-0123456789abcdef-0123456789abcdef",
                ["Swagger:Enabled"] = "false",
            });
        });
        builder.ConfigureServices(services =>
        {
            services.RemoveAll<DatabaseOptions>();
            services.AddSingleton(new DatabaseOptions
            {
                DefaultConnection = "Server=localhost;Database=Sandesh_Auth_Test;Integrated Security=True;TrustServerCertificate=True;MultipleActiveResultSets=True"
            });
            services.RemoveAll<ISmsSender>();
            services.AddSingleton<ISmsSender>(Sms);
        });
    }
}
