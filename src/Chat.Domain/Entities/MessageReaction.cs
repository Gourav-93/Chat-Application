namespace Chat.Domain.Entities;

public sealed class MessageReaction
{
    public int MessageId { get; set; }
    public Guid UserId { get; set; }
    public string Emoji { get; set; } = string.Empty;
    public DateTime UpdatedAt { get; set; }
    public Message Message { get; set; } = null!;
    public User User { get; set; } = null!;
}
