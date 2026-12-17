using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

namespace PrintOn24.PrinterAlertAgent;

public sealed class LocalPrinterAlertApi(
    WindowsPrinterMonitor monitor,
    AlertTransitionJournal journal) : IAsyncDisposable
{
    public const int Port = 48765;

    private static readonly HashSet<string> AllowedOrigins = new(StringComparer.OrdinalIgnoreCase)
    {
        "https://printon24.in",
        "https://www.printon24.in",
        "https://partner.printon24.in",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    };

    private WebApplication? application;

    public async Task StartAsync(CancellationToken cancellationToken = default)
    {
        if (application is not null)
        {
            throw new InvalidOperationException("The local printer alert API has already been started.");
        }

        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls($"http://127.0.0.1:{Port}");
        builder.Logging.ClearProviders();

        var app = builder.Build();
        app.Use(HandleBrowserAccess);
        app.MapGet("/health", () => Results.Ok(new
        {
            connected = true,
            agentVersion = "0.3.1",
            machineName = Environment.MachineName,
        }));
        app.MapGet("/alerts", () => Results.Ok(new
        {
            agentVersion = "0.3.1",
            machineName = Environment.MachineName,
            generatedAt = DateTimeOffset.UtcNow,
            activeAlerts = monitor.ActiveAlerts,
            recentEvents = journal.ReadRecent(30),
        }));
        app.MapPost("/print-jobs/cancel", (CancelPrintJobsRequest request) =>
        {
            try
            {
                return Results.Ok(monitor.CancelPrintJobs(request));
            }
            catch (ArgumentException error)
            {
                return Results.BadRequest(new { error = error.Message });
            }
            catch (Exception error)
            {
                return Results.Problem(
                    title: "Could not cancel PrintOn24 jobs",
                    detail: error.Message,
                    statusCode: StatusCodes.Status500InternalServerError);
            }
        });

        await app.StartAsync(cancellationToken);
        application = app;
    }

    private static async Task HandleBrowserAccess(HttpContext context, RequestDelegate next)
    {
        var origin = context.Request.Headers.Origin.ToString();
        if (!string.IsNullOrEmpty(origin) && !IsAllowedOrigin(origin))
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            return;
        }

        if (!string.IsNullOrEmpty(origin))
        {
            context.Response.Headers.AccessControlAllowOrigin = origin;
            context.Response.Headers.AccessControlAllowMethods = "GET, POST, OPTIONS";
            context.Response.Headers.AccessControlAllowHeaders = "Content-Type";
            context.Response.Headers["Access-Control-Allow-Private-Network"] = "true";
            context.Response.Headers.AccessControlMaxAge = "600";
            context.Response.Headers.Vary = "Origin";
        }

        if (HttpMethods.IsOptions(context.Request.Method))
        {
            context.Response.StatusCode = StatusCodes.Status204NoContent;
            return;
        }

        if (!HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsPost(context.Request.Method))
        {
            context.Response.StatusCode = StatusCodes.Status405MethodNotAllowed;
            return;
        }

        await next(context);
    }

    private static bool IsAllowedOrigin(string origin)
    {
        if (AllowedOrigins.Contains(origin))
        {
            return true;
        }

        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) ||
            !string.IsNullOrEmpty(uri.UserInfo) ||
            !string.IsNullOrEmpty(uri.Query) ||
            !string.IsNullOrEmpty(uri.Fragment) ||
            uri.AbsolutePath != "/")
        {
            return false;
        }

        var host = uri.Host;
        var isPrintOn24Site =
            uri.Scheme == Uri.UriSchemeHttps &&
            (host.Equals("printon24.in", StringComparison.OrdinalIgnoreCase) ||
             host.EndsWith(".printon24.in", StringComparison.OrdinalIgnoreCase));

        return isPrintOn24Site && uri.IsDefaultPort;
    }

    public async ValueTask DisposeAsync()
    {
        if (application is null)
        {
            return;
        }

        await application.StopAsync();
        await application.DisposeAsync();
        application = null;
    }
}
