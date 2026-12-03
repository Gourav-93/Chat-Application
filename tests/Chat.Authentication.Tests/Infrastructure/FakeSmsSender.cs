using System.Collections.Concurrent;
using Chat.Application.Interfaces;

namespace Chat.Authentication.Tests.Infrastructure;

public sealed class FakeSmsSender : ISmsSender
{
    private readonly ConcurrentDictionary<string, string> _codes = new(StringComparer.Ordinal);
    private int _fail;

    public bool FailDelivery
    {
        get => Volatile.Read(ref _fail) == 1;
        set => Interlocked.Exchange(ref _fail, value ? 1 : 0);
    }

    public Task SendOtpAsync(string mobileNumber, string otp)
    {
        if (FailDelivery)
            throw new InvalidOperationException("Synthetic SMS delivery failure.");

        _codes[mobileNumber] = otp;
        return Task.CompletedTask;
    }

    public bool TryGetCode(string mobileNumber, out string code) =>
        _codes.TryGetValue(mobileNumber, out code!);

    public void Clear() => _codes.Clear();
}
