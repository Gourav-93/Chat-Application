using Chat.Api.Controllers;
using Chat.Application.Interfaces;
using Chat.Application.Configuration;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Chat.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using System.Data.Common;

namespace Chat.Authentication.Tests.Infrastructure;

public sealed class AuthWebApplicationFactory : WebApplicationFactory<AuthController>
{
    public FakeSmsSender Sms { get; } = new();
    public ActiveSessionFaultSwitch ActiveSessionFault { get; } = new();
    public SqlCommandCounter SqlCommands { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        BrowserHostLease.ThrowIfHeldByAnotherProcess();
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, configuration) =>
        {
            var keyA = Convert.ToBase64String(Enumerable.Range(1, 32).Select(i => (byte)i).ToArray());
            var keyB = Convert.ToBase64String(Enumerable.Range(33, 32).Select(i => (byte)i).ToArray());
            configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] = "Server=127.0.0.1;Database=Sandesh_Auth_Test;Integrated Security=True;Encrypt=False;TrustServerCertificate=True;MultipleActiveResultSets=True",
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
            services.RemoveAll<ChatDbContext>();
            services.RemoveAll<DbContextOptions<ChatDbContext>>();
            services.RemoveAll<DatabaseOptions>();
            services.AddSingleton(new DatabaseOptions
            {
                DefaultConnection = "Server=127.0.0.1;Database=Sandesh_Auth_Test;Integrated Security=True;Encrypt=False;TrustServerCertificate=True;MultipleActiveResultSets=True"
            });
            services.RemoveAll<ISmsSender>();
            services.AddSingleton<ISmsSender>(Sms);
            services.AddDbContext<ChatDbContext>((sp, options) =>
                options.UseSqlServer(sp.GetRequiredService<DatabaseOptions>().DefaultConnection)
                    .AddInterceptors(new ActiveSessionValidationFaultInterceptor(ActiveSessionFault), new CountingDbCommandInterceptor(SqlCommands)));
        });
    }
}

public static class BrowserHostLease
{
    public static string LockPath => Path.Combine(Path.GetTempPath(), "sandesh-auth-test-browser-host.lock");

    public static void ThrowIfHeldByAnotherProcess()
    {
        if (File.Exists(LockPath) &&
            !string.Equals(Environment.GetEnvironmentVariable("SANDESH_BROWSER_HOST_OWNER"), "1", StringComparison.Ordinal))
            throw new InvalidOperationException("The isolated browser host is active; database-resetting tests must wait until it stops.");
    }
}

public sealed class SqlCommandCounter
{
    private int _count;
    public int Count => Volatile.Read(ref _count);
    public void Reset() => Interlocked.Exchange(ref _count, 0);
    public void Increment() => Interlocked.Increment(ref _count);
}

public sealed class CountingDbCommandInterceptor(SqlCommandCounter counter) : DbCommandInterceptor
{
    public override InterceptionResult<DbDataReader> ReaderExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result)
    { counter.Increment(); return result; }
    public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
    { counter.Increment(); return new ValueTask<InterceptionResult<DbDataReader>>(result); }
    public override InterceptionResult<object> ScalarExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<object> result)
    { counter.Increment(); return result; }
    public override ValueTask<InterceptionResult<object>> ScalarExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<object> result, CancellationToken cancellationToken = default)
    { counter.Increment(); return new ValueTask<InterceptionResult<object>>(result); }
    public override InterceptionResult<int> NonQueryExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<int> result)
    { counter.Increment(); return result; }
    public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
    { counter.Increment(); return new ValueTask<InterceptionResult<int>>(result); }
}

public sealed class ActiveSessionFaultSwitch
{
    public volatile bool Enabled;
}

public sealed class ActiveSessionValidationFaultInterceptor(ActiveSessionFaultSwitch fault) : DbCommandInterceptor
{
    private static bool IsActiveSessionQuery(DbCommand command) =>
        command.CommandText.Contains("ActiveSessionId", StringComparison.OrdinalIgnoreCase) &&
        command.CommandText.Contains("SessionExpiresAt", StringComparison.OrdinalIgnoreCase);

    public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData,
        InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
    {
        if (fault.Enabled && IsActiveSessionQuery(command))
            throw new InvalidOperationException("Test-only active-session database failure.");
        return new ValueTask<InterceptionResult<DbDataReader>>(result);
    }
}
