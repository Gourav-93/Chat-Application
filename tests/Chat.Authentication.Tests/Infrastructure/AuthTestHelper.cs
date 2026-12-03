namespace Chat.Authentication.Tests.Infrastructure;

public static class AuthTestHelper
{
    private static long _sequence;

    public static string TestMobile(string suffix)
    {
        var seed = (DateTime.UtcNow.Ticks / TimeSpan.TicksPerMillisecond + Math.Abs(Interlocked.Increment(ref _sequence))) % 899999999;
        return $"+91{9000000000L + seed:D10}";
    }
}
