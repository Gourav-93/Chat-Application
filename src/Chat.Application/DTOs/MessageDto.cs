namespace Chat.Application.DTOs;
public class MessageDto
{
  public int? ReplyToMessageId { get; set; }
  public ReplyPreviewDto? ReplyPreview { get; set; }
  internal MessageDto CopyForViewer() => (MessageDto)MemberwiseClone();
  public LocationDto? Location { get; set; }
  public int Type {get;set;}
  public List<AttachmentDto> Attachments {get;set;}=[];
  public int Id {get; set;}
  public int ConversationId {get; set;}
  public Guid SenderId {get; set;}

  public string SenderName {get; set;} = string.Empty;
  public Guid ReceiverId { get; set; }
  public string Text {get; set;} = string.Empty;
  public DateTime SentAt {get; set;}
  public DateTime? DeliveredAt { get; set; }
  public DateTime? ReadAt { get; set; }
  public DateTime? EditedAt { get; set; }
    public bool IsDeletedForEveryone { get; set; }
  public List<ReactionSummaryDto> Reactions { get; set; } = [];
}

public sealed record ReactionParticipantDto(string Name, bool IsViewer);
public sealed record ReactionSummaryDto(string Emoji, int Count, bool ReactedByMe, string[] Names)
{
  public ReactionParticipantDto[] Reactors { get; init; } = [];
}
public sealed record MessageReactionDto(int MessageId, int ConversationId, List<ReactionSummaryDto> Reactions);

public sealed record ReplyPreviewDto(Guid? SenderId, string? SenderName, string Text, string? Kind, DateTime? SentAt = null);
