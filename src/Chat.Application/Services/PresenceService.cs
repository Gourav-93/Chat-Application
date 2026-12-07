
using System.Collections.Concurrent;
using Chat.Application.DTOs;
using Chat.Application.Interfaces;
using Chat.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;
using Chat.Infrastructure.Services;

namespace Chat.Application.Services;

public class PresenceService : IPresenceService
{
    private readonly IPresenceTracker _tracker;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IHostApplicationLifetime _applicationLifetime;

    private readonly ConcurrentDictionary<Guid, CancellationTokenSource>
        _pendingDisconnects = new();

    private readonly ConcurrentDictionary<Guid, SemaphoreSlim> _locks = new();

    private readonly TimeSpan _gracePeriod = TimeSpan.FromSeconds(5);

    public PresenceService(
        IPresenceTracker tracker,
        IServiceScopeFactory scopeFactory,
        IHostApplicationLifetime applicationLifetime)
    {
        _tracker = tracker;
        _scopeFactory = scopeFactory;
        _applicationLifetime = applicationLifetime;
        _applicationLifetime.ApplicationStopping.Register(CancelPendingDisconnects);
    }

    private void CancelPendingDisconnects()
    {
        foreach (var pending in _pendingDisconnects.Values)
        {
            pending.Cancel();
        }
    }

    public async Task<bool> UserConnectedAsync(Guid userId, string connectionId)
    {
        var userLock = _locks.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));

        await userLock.WaitAsync();

        try
        {
            bool isReconnecting =
                _pendingDisconnects.TryGetValue(userId, out var pending);

            if (isReconnecting)
                pending!.Cancel();

            bool isFirstConnection =
                await _tracker.UserConnectedAsync(userId, connectionId);

            return isFirstConnection && !isReconnecting;
        }
        finally
        {
            userLock.Release();
        }
    }

    public async Task<bool> UserDisconnectedAsync(Guid userId, string connectionId)
    {
        var userLock = _locks.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));

        await userLock.WaitAsync();

        CancellationTokenSource? cancellation = null;

        try
        {
            bool isLastConnection =
                await _tracker.UserDisconnectedAsync(userId, connectionId);

            if (!isLastConnection)
                return false;

            cancellation = new CancellationTokenSource();
            _pendingDisconnects[userId] = cancellation;
        }
        finally
        {
            userLock.Release();
        }

        try
        {
            if (_applicationLifetime.ApplicationStopping.IsCancellationRequested)
                return false;

            await Task.Delay(_gracePeriod, cancellation.Token);

            await userLock.WaitAsync();

            try
            {
                if (!_pendingDisconnects.TryGetValue(userId, out var current) ||
                    current != cancellation)
                    return false;

                if (await _tracker.IsOnlineAsync(userId))
                    return false;

                if (_applicationLifetime.ApplicationStopping.IsCancellationRequested)
                    return false;

                using var scope = _scopeFactory.CreateScope();

                var context = scope.ServiceProvider
                    .GetRequiredService<ChatDbContext>();

                var user = await context.Users
                    .FirstOrDefaultAsync(u => u.Id == userId);

                if (user == null)
                    return false;

                user.LastSeenAt = DateTime.UtcNow;

                await context.SaveChangesAsync();

                return true;
            }
            finally
            {
                userLock.Release();
            }
        }
        catch (OperationCanceledException)
        {
            return false;
        }
        catch (ObjectDisposedException) when (_applicationLifetime.ApplicationStopping.IsCancellationRequested)
        {
            return false;
        }
        finally
        {
            await userLock.WaitAsync();

            try
            {
                if (_pendingDisconnects.TryGetValue(userId, out var current) &&
                    current == cancellation)
                {
                    _pendingDisconnects.TryRemove(userId, out _);
                }
            }
            finally
            {
                userLock.Release();
                cancellation.Dispose();
            }
        }
    }

    public async Task<UserStatusDto> GetUserStatusAsync(Guid userId)
    {
        bool isOnline = await _tracker.IsOnlineAsync(userId);

        if (!isOnline && _pendingDisconnects.ContainsKey(userId))
            isOnline = true;

        int connectionCount =
            await _tracker.GetConnectionCountAsync(userId);

        using var scope = _scopeFactory.CreateScope();

        var context = scope.ServiceProvider
            .GetRequiredService<ChatDbContext>();

        var user = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == userId);

        return new UserStatusDto
        {
            UserId = userId,
            UserName = user is null ? string.Empty : scope.ServiceProvider.GetRequiredService<ProtectedFields>().UserName(user),
            IsOnline = isOnline,
            ConnectionCount = connectionCount,
            LastSeenAt = isOnline ? null : ConvertToIST(user?.LastSeenAt)
        };
    }
    private static DateTime? ConvertToIST(DateTime? utcTime)
    {
        if (utcTime == null)
            return null;

        TimeZoneInfo istZone = TimeZoneInfo.FindSystemTimeZoneById(
            OperatingSystem.IsWindows()
                ? "India Standard Time"
                : "Asia/Kolkata"
        );

        DateTime utc = DateTime.SpecifyKind(
            utcTime.Value,
            DateTimeKind.Utc
        );

        return TimeZoneInfo.ConvertTimeFromUtc(utc, istZone);
    }
}
